#!/usr/bin/env python3
"""
Loads the metadata JSON once, then loops asking for the number of masks to visualize.
Press Ctrl+C to exit.
"""
import json
import random
import requests
import numpy as np
from PIL import Image
from io import BytesIO
from pycocotools import mask as maskUtils
import matplotlib.pyplot as plt

# ── Config ────────────────────────────────────────────────────────────────────
JSON_PATH  = "data/seg_16_04_2026_metadata_deduplicated.json"
GCS_BASE   = "https://storage.googleapis.com/falcon-vlm-labeling-data/version_2/"
OUT_FILE   = "mask_image_debug.png"

COLORS = [
    [255,  82,  82],
    [ 82, 255, 107],
    [ 82, 166, 255],
    [255, 200,  82],
    [200,  82, 255],
    [ 82, 255, 220],
    [255, 140,  82],
    [140, 255,  82],
    [ 82, 220, 255],
    [255,  82, 200],
    [255, 255,  82],
    [ 82,  82, 255],
]

# ── Load JSON once ────────────────────────────────────────────────────────────
print(f"Loading {JSON_PATH} …")
with open(JSON_PATH) as f:
    data = json.load(f)
print(f"Loaded {len(data):,} records.\n")

# ── Main loop ─────────────────────────────────────────────────────────────────
while True:
    try:
        raw = input("Number of masks (or 'q' to quit): ").strip()
    except (EOFError, KeyboardInterrupt):
        print("\nBye!")
        break

    if raw.lower() in ("q", "quit", "exit"):
        print("Bye!")
        break

    try:
        NUM_MASKS = int(raw)
    except ValueError:
        print("  Please enter a number."); continue

    pool = [r for r in data if len(r.get("pred_rles", [])) == NUM_MASKS]
    if not pool:
        print(f"  No records found with exactly {NUM_MASKS} mask(s)."); continue

    print(f"  {len(pool):,} records match. Picking random…")
    rec = random.choice(pool)
    print(f"  Image      : {rec['new_image_name']}")
    print(f"  Expression : {rec.get('expression', '')}")

    url  = GCS_BASE + "verson_2_16_04_2026/" + rec["new_image_name"]
    try:
        resp = requests.get(url, timeout=30); resp.raise_for_status()
    except Exception as e:
        print(f"  Image fetch failed: {e}"); continue

    img    = np.array(Image.open(BytesIO(resp.content)).convert("RGB"))
    ih, iw = img.shape[:2]
    overlay = img.copy().astype(float)

    for i, rle in enumerate(rec["pred_rles"]):
        coco_rle = {"size": rle["size"], "counts": rle["counts"].encode()}
        m = maskUtils.decode(coco_rle)
        rh, rw = rle["size"]
        if (rh, rw) != (ih, iw):
            m = np.array(Image.fromarray(m).resize((iw, ih), Image.NEAREST))
        fg = m == 1
        c  = COLORS[i % len(COLORS)]
        overlay[fg] = overlay[fg] * 0.4 + np.array(c) * 0.6

    overlay = np.clip(overlay, 0, 255).astype(np.uint8)

    fig, axes = plt.subplots(1, 2, figsize=(14, 6))
    axes[0].imshow(img);     axes[0].set_title("Original");  axes[0].axis("off")
    axes[1].imshow(overlay)
    axes[1].set_title(f'{NUM_MASKS} mask{"s" if NUM_MASKS != 1 else ""}  |  "{rec.get("expression","")}"')
    axes[1].axis("off")
    plt.tight_layout()
    plt.savefig(OUT_FILE, dpi=150, bbox_inches="tight")
    plt.close()
    print(f"  Saved: {OUT_FILE}\n")
