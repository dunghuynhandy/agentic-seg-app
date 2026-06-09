#!/usr/bin/env python3
"""
Fetch a random record from the DB and visualize its masks on the image.
Run: python3 check_record.py
"""
import sys, json
import numpy as np
import matplotlib.pyplot as plt
import matplotlib.patches as patches
import requests
from PIL import Image
from io import BytesIO
from pycocotools import mask as maskUtils

sys.path.insert(0, __file__.rsplit("/", 1)[0])
from utils import make_conn

GCS_BASE = "https://storage.googleapis.com/falcon-vlm-labeling-data/version_2/"

# ── Fetch random record + masks ───────────────────────────────────────────────
conn = make_conn()
with conn.cursor() as cur:
    cur.execute("""
        SELECT query_id, image_name, expression, image_width, image_height
        FROM metadata_seg
        ORDER BY RAND()
        LIMIT 1
    """)
    meta = cur.fetchone()

    cur.execute("""
        SELECT mask_index, rle, bbox
        FROM masks_seg
        WHERE query_id = %s
        ORDER BY mask_index
    """, (meta["query_id"],))
    mask_rows = cur.fetchall()
conn.close()

print(f"query_id   : {meta['query_id']}")
print(f"expression : {meta['expression']}")
print(f"image_name : {meta['image_name']}")
print(f"image size : {meta['image_width']} × {meta['image_height']}")
print(f"masks      : {len(mask_rows)}")

# ── Load image from GCS ───────────────────────────────────────────────────────
url = GCS_BASE + meta["image_name"]
print(f"Loading: {url}")
resp = requests.get(url, timeout=30)
resp.raise_for_status()
img = np.array(Image.open(BytesIO(resp.content)).convert("RGB"))
print(f"Image shape: {img.shape}")

# ── Visualize ─────────────────────────────────────────────────────────────────
COLORS = plt.cm.get_cmap("tab20", max(len(mask_rows), 1))

fig, ax = plt.subplots(figsize=(12, 8))
ax.imshow(img)
ax.set_title(
    f'query_id={meta["query_id"]}  |  "{meta["expression"]}"  |  {len(mask_rows)} masks',
    fontsize=13, fontweight="bold", pad=10
)

overlay = np.zeros((*img.shape[:2], 4), dtype=np.float32)

for i, row in enumerate(mask_rows):
    rle_obj  = json.loads(row["rle"])
    coco_rle = {
        "size":   rle_obj["size"],
        "counts": rle_obj["counts"].encode() if isinstance(rle_obj["counts"], str) else rle_obj["counts"],
    }
    binary_mask = maskUtils.decode(coco_rle)

    # Scale mask to image size if needed
    rle_h, rle_w = rle_obj["size"]
    img_h, img_w = img.shape[:2]
    if (rle_h, rle_w) != (img_h, img_w):
        binary_mask = np.array(
            Image.fromarray(binary_mask).resize((img_w, img_h), Image.NEAREST)
        )

    color = COLORS(i)[:3]
    overlay[binary_mask == 1, :3] = color
    overlay[binary_mask == 1,  3] = 0.45

    if row["bbox"]:
        x, y, w, h = json.loads(row["bbox"])
        ax.add_patch(patches.Rectangle(
            (x, y), w, h,
            linewidth=1.2, edgecolor=color, facecolor="none", alpha=0.9
        ))
        ax.text(x, y - 3, str(i + 1), color=color, fontsize=7, fontweight="bold")

ax.imshow(overlay)
ax.axis("off")
plt.tight_layout()
plt.savefig("debug.png", dpi=150, bbox_inches="tight")
print("Saved: debug.png")
