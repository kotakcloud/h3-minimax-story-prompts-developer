"""H3 Workshop: faster vision patch embedding in ComfyUI (no nodes, only a patch at startup).

On this PC (RTX 5060 Ti, torch 2.9 / cu130) a plain torch Conv3d whose kernel equals its stride, fed input that is
already cut into single patches (the Qwen-VL vision patch embed in transformers), took 25-50 s per picture. The same
maths as one matrix multiply takes well under a second and gives the same result. This made the H3 post-render check
(VRGDG_GeneralVLM with Qwen3-VL) go from about 3 minutes to about 15 seconds.

Only exact torch.nn.Conv3d instances with that shape take the fast path (output is 1x1x1 per patch, so it is exactly a
linear layer). ComfyUI's own ops subclasses and every other Conv3d use (video VAEs, patchify with larger input) are
untouched. Install: copy this folder into ComfyUI/custom_nodes and restart ComfyUI.
"""
import torch
import torch.nn.functional as F

_original_forward = torch.nn.Conv3d.forward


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


def _forward(self, x):
    if _single_patch(self, x):
        weight = self.weight.reshape(self.out_channels, -1)
        out = F.linear(x.reshape(x.shape[0], -1).to(weight.dtype), weight, self.bias)
        return out.view(x.shape[0], self.out_channels, 1, 1, 1)
    return _original_forward(self, x)


if not getattr(torch.nn.Conv3d.forward, "_h3_speedup", False):
    _forward._h3_speedup = True
    torch.nn.Conv3d.forward = _forward
    print("[h3_conv3d_speedup] single-patch Conv3d runs as a matrix multiply")

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
