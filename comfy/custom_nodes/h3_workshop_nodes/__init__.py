"""H3 Workshop nodes for ComfyUI. Install: copy this folder into ComfyUI/custom_nodes and restart ComfyUI.

1) Speed-up (applied at startup, no node): on this PC (RTX 5060 Ti, torch 2.9 / cu130) a bf16 torch Conv3d whose kernel
   equals its stride, fed input already cut into single patches (the Qwen-VL vision patch embed in transformers), took
   21-50 s per picture. As one matrix multiply it takes about a millisecond with the same result. Only exact
   torch.nn.Conv3d instances with that shape take the fast path; ComfyUI's own ops and other Conv3d uses are untouched.

2) H3 Vision Check / H3 Vision Unload: the post-render check of the H3 Story Prompt Workshop. Loads a local
   vision-language model (a transformers folder) and answers one question about up to 8 pictures with greedy decoding.
   It returns the model's whole answer and fails loudly, so the app shows the real error.
"""
import gc
import os
import re

import torch
import torch.nn.functional as F

# ---------------------------------------------------------------- 1) Conv3d speed-up

_original_conv3d_forward = torch.nn.Conv3d.forward


def _single_patch(module, x) -> bool:
    return (
        type(module) is torch.nn.Conv3d
        and x.dim() == 5
        and module.groups == 1
        and module.padding_mode == "zeros"
        and tuple(module.stride) == tuple(module.kernel_size)
        and tuple(x.shape[2:]) == tuple(module.kernel_size)
        and all(p == 0 for p in module.padding)
        and all(d == 1 for d in module.dilation)
    )


def _conv3d_forward(self, x):
    if _single_patch(self, x):
        weight = self.weight.reshape(self.out_channels, -1)
        out = F.linear(x.reshape(x.shape[0], -1).to(weight.dtype), weight, self.bias)
        return out.view(x.shape[0], self.out_channels, 1, 1, 1)
    return _original_conv3d_forward(self, x)


if not getattr(torch.nn.Conv3d.forward, "_h3_speedup", False):
    _conv3d_forward._h3_speedup = True
    torch.nn.Conv3d.forward = _conv3d_forward
    print("[h3_workshop_nodes] single-patch Conv3d runs as a matrix multiply")

# ---------------------------------------------------------------- 2) Vision check

MAX_IMAGES = 8
_loaded = {"key": None, "model": None, "processor": None}


def _free():
    _loaded.update(key=None, model=None, processor=None)
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def _fix_user_agent():
    """Inside ComfyUI, huggingface_hub built the user agent with an empty extra, so it ended in "; " and httpx refused it
    ("Illegal header value"). That broke every Hub request of the `kernels` package (FP8 models). Trim the end."""
    try:
        from huggingface_hub.utils import _headers
    except ImportError:
        return
    original = _headers._http_user_agent
    if getattr(original, "_h3", False):
        return

    def user_agent(*args, **kwargs):
        return original(*args, **kwargs).rstrip("; ")

    user_agent._h3 = True
    _headers._http_user_agent = user_agent


def _trust_official_kernels():
    """FP8 models fetch their matmul kernel from Hugging Face's own `kernels-community` org. The `kernels` package checks
    the publisher online and fails when that request fails (seen inside ComfyUI). Trust exactly that publisher; every
    other repository still goes through the normal check."""
    _fix_user_agent()
    try:
        import kernels.utils as kernel_utils
    except ImportError:
        return
    original = kernel_utils._check_trust_remote_code
    if getattr(original, "_h3", False):
        return

    def check(repo_id, trust_remote_code):
        if repo_id.split("/", 1)[0] == "kernels-community":
            return None
        return original(repo_id, trust_remote_code)

    check._h3 = True
    kernel_utils._check_trust_remote_code = check


def _load(path: str, four_bit: bool):
    _trust_official_kernels()
    key = (os.path.normcase(os.path.abspath(path)), four_bit)
    if _loaded["key"] == key:
        return _loaded["model"], _loaded["processor"]
    _free()
    if not os.path.isfile(os.path.join(path, "config.json")):
        raise FileNotFoundError(f"No model folder at {path} (config.json missing).")
    try:  # make room: ComfyUI's own cached models leave the GPU first
        import comfy.model_management as mm
        mm.unload_all_models()
        mm.soft_empty_cache()
    except Exception:
        pass
    from transformers import AutoModelForImageTextToText, AutoProcessor

    kwargs = {"dtype": torch.bfloat16, "device_map": "auto", "attn_implementation": "sdpa"}
    if four_bit:
        from transformers import BitsAndBytesConfig

        kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.bfloat16, bnb_4bit_use_double_quant=True,
            llm_int8_skip_modules=["vision_tower", "vision_model", "visual", "multi_modal_projector", "embed_vision", "embed_audio", "audio_tower", "lm_head"],
        )
    processor = AutoProcessor.from_pretrained(path)
    model = AutoModelForImageTextToText.from_pretrained(path, **kwargs).eval()
    _loaded.update(key=key, model=model, processor=processor)
    return model, processor


def _interrupted() -> bool:
    try:
        import comfy.model_management as mm
        return bool(mm.processing_interrupted())
    except Exception:
        return False


def _raise_if_interrupted():
    try:
        import comfy.model_management as mm
    except Exception:
        return
    mm.throw_exception_if_processing_interrupted()


def _interrupt_criteria():
    """Stops generating at the next token once ComfyUI is interrupted (the H3 app's Cancel), instead of finishing."""
    from transformers import StoppingCriteria, StoppingCriteriaList

    class Interrupted(StoppingCriteria):
        def __call__(self, input_ids, scores, **kwargs):
            return torch.full((input_ids.shape[0],), _interrupted(), dtype=torch.bool, device=input_ids.device)

    return StoppingCriteriaList([Interrupted()])


def _to_pil(image):
    from PIL import Image

    array = (image[0].clamp(0, 1) * 255).round().to(torch.uint8).cpu().numpy()
    return Image.fromarray(array).convert("RGB")


class H3VisionCheck:
    @classmethod
    def INPUT_TYPES(cls):
        optional = {f"image{i}": ("IMAGE",) for i in range(1, MAX_IMAGES + 1)}
        return {
            "required": {
                "model_path": ("STRING", {"default": "", "tooltip": "Folder of a transformers vision-language model."}),
                "question": ("STRING", {"multiline": True, "default": ""}),
                "max_new_tokens": ("INT", {"default": 300, "min": 1, "max": 4096}),
                "load_in_4bit": ("BOOLEAN", {"default": False, "tooltip": "Quantize to 4-bit while loading (for bf16 models too big for the GPU)."}),
            },
            "optional": optional,
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("text",)
    FUNCTION = "run"
    CATEGORY = "H3 Workshop"

    def run(self, model_path, question, max_new_tokens, load_in_4bit, **images):
        pictures = [_to_pil(images[f"image{i}"]) for i in range(1, MAX_IMAGES + 1) if images.get(f"image{i}") is not None]
        if not pictures:
            raise ValueError("H3 Vision Check needs at least one picture.")
        model, processor = _load(model_path.strip(), bool(load_in_4bit))
        content = [{"type": "image", "image": picture} for picture in pictures] + [{"type": "text", "text": question}]
        inputs = processor.apply_chat_template(
            [{"role": "user", "content": content}], add_generation_prompt=True, tokenize=True, return_dict=True,
            return_tensors="pt",
        ).to(model.device)
        with torch.inference_mode():
            out = model.generate(**inputs, max_new_tokens=int(max_new_tokens), do_sample=False, stopping_criteria=_interrupt_criteria())
        _raise_if_interrupted()
        text = processor.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True)
        text = re.sub(r"(?s)<think>.*?</think>", "", text).strip()
        if not text:
            raise RuntimeError("The model returned an empty answer.")
        return (text,)


class H3VisionUnload:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}}

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("text",)
    FUNCTION = "run"
    CATEGORY = "H3 Workshop"

    def run(self):
        had = _loaded["key"] is not None
        _free()
        return ("freed" if had else "nothing loaded",)


NODE_CLASS_MAPPINGS = {"H3VisionCheck": H3VisionCheck, "H3VisionUnload": H3VisionUnload}
NODE_DISPLAY_NAME_MAPPINGS = {"H3VisionCheck": "H3 Vision Check", "H3VisionUnload": "H3 Vision Unload"}
