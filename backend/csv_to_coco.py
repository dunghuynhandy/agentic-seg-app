#!/usr/bin/env python3
"""
Convert export CSV (training_all.csv) to COCO object-detection JSON for DETR, SAM-style
pipelines (Torchvision COCO, Detectron2, etc.).

- Expects columns: split, query_id, image_name, boxes_json (boxes as x,y,w,h in pixels).
- Skips rows where split != "included" or boxes_json is empty.

COCO requires each image to have width and height in the JSON (many trainers read them for
resize/validation). That is not the same as loading pixels: we set W×H by (1) parsing names/paths
like *_1024.png or folders like .../1024/..., else (2) default 1024×1024. Only if you pass
--images-root do we open files with PIL to get exact dimensions.

Category labels (--category-mode):
  infer  — map path/folder names to coarse classes (gun, key, knife, …) via keywords.
  folder — one COCO category per distinct first directory segment (fine-grained).

Usage:
  python csv_to_coco.py training_all.csv --out coco_instances.json
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# Order matters: first match wins (e.g. gun before belt for dirty_belt_2guns).
_SUBSTRING_RULES: List[Tuple[str, Tuple[str, ...]]] = [
    ("gun", ("2guns", "guns", "gun_set", "gun_female", "_gun_", "/gun_", "gun/")),
    ("knife", ("swiss-knife", "knife_set", "kitchen_knife", "_knife_", "knife/", "/knife")),
    ("key", ("car_key", "_key_", "_keys", "key_set", "/keys/")),
    ("usb", ("usb_", "_usb", "/usb")),
    ("cable", ("/cable", "cable/", "_cable")),
    ("alcohol", ("alcohol",)),
    ("pill", ("pharma", "pills")),
    ("coin", ("coins", "coin_", "/coins")),
    ("cigarette", ("cigarette",)),
    ("organic", ("organic", "multiple_organic")),
    ("belt", ("suicide_belt", "dirty_belt", "_belt_", "/belt")),
    ("kandora", ("kandora",)),
]


def _infer_category(image_name: str) -> str:
    s = image_name.replace("\\", "/")
    sl = s.lower()
    parts = [p for p in s.split("/") if p]
    head = parts[0].lower() if parts else ""
    # Top-level folder names like Key/, USB_set1
    if head in ("key", "keys"):
        return "key"
    if head.startswith("usb"):
        return "usb"
    if head.lower() == "cable":
        return "cable"
    for cat, needles in _SUBSTRING_RULES:
        for n in needles:
            if n in sl:
                return cat
    first = sl.split("/")[0] if sl else "unknown"
    slug = re.sub(r"[^a-z0-9]+", "_", first).strip("_") or "unknown"
    return slug


def _category_from_folder(image_name: str) -> str:
    s = image_name.replace("\\", "/")
    if not s or "/" not in s:
        stem = Path(s).stem
        return stem or "unknown"
    return s.split("/")[0]


def _parse_boxes_json(raw: str) -> List[Dict[str, Any]]:
    if not raw or raw.strip() in ("", "[]", "null"):
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


def _box_to_coco_bbox(box: Dict[str, Any]) -> Optional[List[float]]:
    """App boxes: x,y,w,h (top-left, size). COCO: [x, y, width, height]."""
    try:
        x = float(box["x"])
        y = float(box["y"])
        w = float(box["w"])
        h = float(box["h"])
    except (KeyError, TypeError, ValueError):
        return None
    if w <= 0 or h <= 0:
        return None
    return [x, y, w, h]


def _read_csv_rows(path: Path) -> Tuple[List[Dict[str, str]], str]:
    raw = path.read_text(encoding="utf-8", errors="replace")
    lines = raw.splitlines(keepends=True)
    start = 0
    if lines and "split," not in lines[0] and "split," not in lines[0][:80]:
        start = 1
    buf = io.StringIO("".join(lines[start:]))
    r = csv.DictReader(buf)
    if not r.fieldnames or "image_name" not in r.fieldnames:
        raise SystemExit(f"No valid CSV header in {path} (need image_name, boxes_json, ...).")
    rows = list(r)
    return rows, ",".join(r.fieldnames or [])


def _image_size(
    images_root: Optional[Path],
    rel_path: str,
    default_wh: Tuple[int, int],
) -> Tuple[int, int]:
    """Resolve COCO image width/height without requiring disk access unless images_root is set."""
    if images_root:
        p = images_root / rel_path
        if p.is_file():
            try:
                from PIL import Image

                with Image.open(p) as im:
                    return im.size[0], im.size[1]
            except Exception:
                pass
    m = re.search(r"_(\d{3,5})\.(png|jpg|jpeg|webp)$", rel_path, re.I)
    if m:
        n = int(m.group(1))
        if 256 <= n <= 4096:
            return n, n
    m2 = re.search(r"/(\d{3,5})/", rel_path.replace("\\", "/"))
    if m2:
        n = int(m2.group(1))
        if 256 <= n <= 4096:
            return n, n
    return default_wh


def csv_to_coco(
    csv_path: Path,
    out_path: Path,
    *,
    images_root: Optional[Path],
    default_wh: Tuple[int, int],
    category_mode: str,
    info_description: str = "Exported from labeling CSV",
) -> None:
    rows, _ = _read_csv_rows(csv_path)

    images_by_file: Dict[str, Dict[str, Any]] = {}
    all_category_names: List[str] = []
    category_to_id: Dict[str, int] = {}

    def get_cat_id(name: str) -> int:
        if name not in category_to_id:
            category_to_id[name] = len(all_category_names) + 1
            all_category_names.append(name)
        return category_to_id[name]

    annotations: List[Dict[str, Any]] = []
    ann_id = 1

    for row in rows:
        if row.get("split") != "included":
            continue
        file_name = (row.get("image_name") or "").strip().replace("\\", "/")
        if not file_name:
            continue
        boxes = _parse_boxes_json(row.get("boxes_json") or "")
        if not boxes:
            continue

        if category_mode == "folder":
            cat_name = _category_from_folder(file_name)
        else:
            cat_name = _infer_category(file_name)
        cat_id = get_cat_id(cat_name)

        if file_name not in images_by_file:
            w, h = _image_size(images_root, file_name, default_wh)
            qid = row.get("query_id", "")
            try:
                qid_int = int(qid)
            except (TypeError, ValueError):
                qid_int = len(images_by_file) + 1
            images_by_file[file_name] = {
                "id": qid_int,
                "file_name": file_name,
                "width": int(w),
                "height": int(h),
            }

        img_rec = images_by_file[file_name]
        image_id = img_rec["id"]

        for item in boxes:
            bdict = item.get("box") if isinstance(item, dict) else None
            if not isinstance(bdict, dict):
                continue
            coco_bbox = _box_to_coco_bbox(bdict)
            if coco_bbox is None:
                continue
            x, y, w, h = coco_bbox
            annotations.append(
                {
                    "id": ann_id,
                    "image_id": image_id,
                    "category_id": cat_id,
                    "bbox": coco_bbox,
                    "area": float(w * h),
                    "iscrowd": 0,
                }
            )
            ann_id += 1

    categories = [{"id": i + 1, "name": all_category_names[i], "supercategory": "object"} for i in range(len(all_category_names))]
    images = sorted(images_by_file.values(), key=lambda im: (im["file_name"], im["id"]))

    coco = {
        "info": {
            "description": info_description,
            "version": "1.0",
        },
        "licenses": [],
        "categories": categories,
        "images": images,
        "annotations": annotations,
    }

    out_path.write_text(json.dumps(coco, indent=2), encoding="utf-8")
    print(
        f"Wrote {out_path} — {len(images)} images, {len(annotations)} annotations, "
        f"{len(categories)} categories.",
        file=sys.stderr,
    )


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("csv", type=Path, help="training_all.csv (or any export CSV)")
    ap.add_argument("--out", type=Path, default=Path("coco_instances.json"))
    ap.add_argument(
        "--images-root",
        type=Path,
        default=None,
        help="Optional: root folder so file_name can be opened; use only for exact width/height from files",
    )
    ap.add_argument(
        "--default-size",
        type=int,
        nargs=2,
        default=[1024, 1024],
        metavar=("W", "H"),
        help="Fallback W×H when path has no 1024-style hint and --images-root is not used (default 1024 1024)",
    )
    ap.add_argument(
        "--category-mode",
        choices=("infer", "folder"),
        default="infer",
        help="infer=coarse keywords (gun,key,…); folder=first path segment as class",
    )
    args = ap.parse_args()
    if not args.csv.is_file():
        sys.exit(f"Not found: {args.csv}")

    csv_to_coco(
        args.csv,
        args.out,
        images_root=args.images_root,
        default_wh=(args.default_size[0], args.default_size[1]),
        category_mode=args.category_mode,
    )


if __name__ == "__main__":
    main()
