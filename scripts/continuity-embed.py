# -*- coding: utf-8 -*-
# Image embeddings for the continuity check (CLIP ViT-H-14 vision tower, the file ComfyUI uses as clip_vision_h).
# Usage: python continuity-embed.py <weights.safetensors> <list.txt> <out.json>
#   list.txt: one image path per line. out.json: {"embeddings": [[...], ...]} with unit-length vectors, same order.
import json, os, sys
import torch
from PIL import Image
from safetensors.torch import load_file
from transformers import CLIPVisionConfig, CLIPVisionModelWithProjection, CLIPImageProcessor

weights, listing, out = sys.argv[1], sys.argv[2], sys.argv[3]
config = CLIPVisionConfig(hidden_size=1280, intermediate_size=5120, num_hidden_layers=32, num_attention_heads=16,
                          image_size=224, patch_size=14, projection_dim=1024, hidden_act="gelu")
model = CLIPVisionModelWithProjection(config)
state = load_file(weights)
state.pop("vision_model.embeddings.position_ids", None)
missing, unexpected = model.load_state_dict(state, strict=False)
if missing or unexpected:
    raise SystemExit(f"weights do not fit the model: missing={missing[:3]} unexpected={unexpected[:3]}")
# CPU by default: the check often runs while ComfyUI renders the next take on the GPU.
device = os.environ.get("CLIP_DEVICE", "cpu")
model = model.to(device).eval()
processor = CLIPImageProcessor(size={"shortest_edge": 224}, crop_size={"height": 224, "width": 224})
paths = [line.strip() for line in open(listing, encoding="utf-8") if line.strip()]
vectors = []
with torch.no_grad():
    for start in range(0, len(paths), 16):
        images = [Image.open(p).convert("RGB") for p in paths[start:start + 16]]
        pixels = processor(images=images, return_tensors="pt")["pixel_values"].to(device)
        emb = model(pixel_values=pixels).image_embeds
        emb = torch.nn.functional.normalize(emb.float(), dim=-1)
        vectors.extend(emb.cpu().tolist())
json.dump({"embeddings": vectors}, open(out, "w", encoding="utf-8"))
print(len(vectors), "embeddings")
