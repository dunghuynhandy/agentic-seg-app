#!/usr/bin/env python3
"""
Push segmentation metadata from a JSON file into:
  - metadata_seg      (one row per image×expression pair)
  - masks_seg         (one row per predicted RLE mask, linked via query_id)
  - batch_metadata_seg (one batch row per BATCH_SIZE items, cycling labelers)

Column values stored in metadata_seg:
  image_path  = LUSTRE_BASE/VERSION_PREFIX/<14-digit-padded-name>.jpg
                e.g. /lustre1/tier2/projects/falcon-mm/andy_things/data/
                     sam2_benchmarks/segmentation_labeling/
                     verson_2_16_04_2026/00000001894916.jpg
  image_name  = VERSION_PREFIX/<14-digit-padded-name>.jpg
                e.g. verson_2_16_04_2026/00000001894916.jpg

Run:
    python3 push_metadata_seg.py [--dry-run] [--limit N]
    python3 push_metadata_seg.py --json data/seg_16_04_2026_metadata_hardest.json
"""
import json
import os
import sys
import argparse
import random
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn
from pycocotools import mask as maskUtils

# ── Config ────────────────────────────────────────────────────────────────────

DEFAULT_JSON = "/home/aiccu/apps/seg_app/backend/data/seg_16_04_2026_metadata_hardest_more_150.json"

VERSION_PREFIX = "verson_2_16_04_2026"
LUSTRE_BASE    = "/lustre1/tier2/projects/falcon-mm/andy_things/data/sam2_benchmarks/segmentation_labeling"

BATCH_SIZE   = 100
NUM_LABELERS = 10
BACKUP_DIR   = os.path.join(os.path.dirname(__file__), "backups")


# ── Helpers ───────────────────────────────────────────────────────────────────

def labeler_for_batch(batch_id: int) -> int:
    return ((batch_id - 1) % NUM_LABELERS) + 1


def next_batch_start(cur) -> int:
    cur.execute("SELECT COALESCE(MAX(batch), 0) AS m FROM metadata_seg")
    row = cur.fetchone()
    return int(row["m"] or 0) + 1


def backup(conn):
    today = date.today().isoformat()
    os.makedirs(BACKUP_DIR, exist_ok=True)
    path = os.path.join(BACKUP_DIR, f"backup_metadata_seg_{today}.json")
    with conn.cursor() as cur:
        cur.execute("SELECT query_id, image_path, batch FROM metadata_seg ORDER BY query_id")
        rows = cur.fetchall()
    with open(path, "w", encoding="utf-8") as f:
        json.dump([dict(r) for r in rows], f, ensure_ascii=False)
    print(f"💾 Backup: {path} ({len(rows)} rows)")


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--limit",   type=int, default=0, help="Process first N records only")
    parser.add_argument("--json",    default=DEFAULT_JSON, help="Path to metadata JSON file")
    args = parser.parse_args()

    json_path = args.json
    if not os.path.isfile(json_path):
        print(f"❌ JSON not found: {json_path}")
        sys.exit(1)

    print(f"📄 Loading {json_path} …")
    with open(json_path, "r", encoding="utf-8") as f:
        records = json.load(f)

    if args.limit > 0:
        records = records[: args.limit]
    print(f"   {len(records)} records loaded")

    # Parse into insert-ready dicts
    parsed = []
    for rec in records:
        image_path = rec["new_image_path"]
        raw_name   = rec["new_image_name"]
        image_name = f"{VERSION_PREFIX}/{raw_name}"
        pred_rles  = rec.get("pred_rles") or []
        # Use size from the first RLE mask: size = [height, width]
        first_rle  = pred_rles[0] if pred_rles else {}
        rle_size   = first_rle.get("size") or [0, 0]
        image_height = int(rle_size[0]) if len(rle_size) > 0 else 0
        image_width  = int(rle_size[1]) if len(rle_size) > 1 else 0
        parsed.append({
            "image_path":   image_path,
            "image_name":   image_name,
            "expression":   (rec.get("expression") or "").strip(),
            "image_width":  image_width,
            "image_height": image_height,
            "pred_rles":    pred_rles,
        })

    random.shuffle(parsed)
    print(f"   {len(parsed)} valid records to insert (shuffled)")

    if args.dry_run:
        print("🔍 Dry-run — no DB writes.")
        if parsed:
            r = parsed[0]
            print(f"   image_path   : {r['image_path']!r}")
            print(f"   image_name   : {r['image_name']!r}")
            print(f"   expression   : {r['expression']!r}")
            print(f"   image_width  : {r['image_width']}")
            print(f"   image_height : {r['image_height']}")
            print(f"   masks        : {len(r['pred_rles'])}")
        return

    conn = make_conn()
    try:
        backup(conn)

        with conn.cursor() as cur:
            batch_id    = next_batch_start(cur)
            batch_start = batch_id
            print(f"📦 Starting at batch = {batch_start}")

            insert_meta = """
                INSERT INTO metadata_seg
                    (image_path, image_name, expression,
                     image_width, image_height, batch)
                VALUES (%s, %s, %s, %s, %s, %s)
            """
            insert_mask = """
                INSERT INTO masks_seg (query_id, mask_index, rle, bbox)
                VALUES (%s, %s, %s, %s)
            """
            insert_batch = """
                INSERT IGNORE INTO batch_metadata_seg (labeler_id, batch)
                VALUES (%s, %s)
            """

            count_in_batch = 0
            inserted_meta  = 0
            inserted_masks = 0
            total          = len(parsed)
            LOG_EVERY      = max(1, total // 20)
            MASK_BATCH     = 500   # rows per executemany call

            mask_buf = []   # buffer of mask tuples flushed every MASK_BATCH rows

            def flush_masks():
                if mask_buf:
                    cur.executemany(insert_mask, mask_buf)
                    mask_buf.clear()

            for rec in parsed:
                # metadata — must stay one-by-one to capture lastrowid
                cur.execute(insert_meta, (
                    rec["image_path"],
                    rec["image_name"],
                    rec["expression"],
                    rec["image_width"],
                    rec["image_height"],
                    batch_id,
                ))
                query_id = cur.lastrowid
                inserted_meta += 1

                for mask_index, rle in enumerate(rec["pred_rles"]):
                    # Compute bbox [x, y, w, h] from the RLE using pycocotools
                    try:
                        coco_rle = {"size": rle["size"],
                                    "counts": rle["counts"].encode() if isinstance(rle["counts"], str) else rle["counts"]}
                        bbox = maskUtils.toBbox(coco_rle).tolist()   # [x, y, w, h]
                        bbox_json = json.dumps(bbox)
                    except Exception:
                        bbox_json = None
                    mask_buf.append((query_id, mask_index,
                                     json.dumps(rle, ensure_ascii=False), bbox_json))
                    inserted_masks += 1
                    if len(mask_buf) >= MASK_BATCH:
                        flush_masks()

                count_in_batch += 1
                if count_in_batch >= BATCH_SIZE:
                    cur.execute(insert_batch, (labeler_for_batch(batch_id), batch_id))
                    batch_id += 1
                    count_in_batch = 0

                if inserted_meta % LOG_EVERY == 0:
                    pct = inserted_meta / total * 100
                    print(f"   … {inserted_meta:,}/{total:,} ({pct:.0f}%)  "
                          f"masks={inserted_masks:,}  batch={batch_id}", flush=True)

            flush_masks()   # remaining masks
            if count_in_batch > 0:
                cur.execute(insert_batch, (labeler_for_batch(batch_id), batch_id))

        conn.commit()
        print(f"✅ Inserted {inserted_meta:,} rows into metadata_seg  (batches {batch_start}–{batch_id})", flush=True)
        print(f"✅ Inserted {inserted_masks:,} rows into masks_seg", flush=True)
        print(f"✅ Assigned batches to labelers 1–{NUM_LABELERS} (cycling)", flush=True)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
