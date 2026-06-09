#!/usr/bin/env python3
"""
Export all 'done' examples for training.
Fetches every query whose latest labeling status = 'done',
along with image info and all current masks.

Output: export_done_examples_<date>.json
"""
import json
import os
import sys
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn

OUT_DIR  = os.path.dirname(os.path.abspath(__file__))
OUT_FILE = os.path.join(OUT_DIR, f"export_done_examples_{date.today().isoformat()}.json")

print("Connecting to DB …")
conn = make_conn()
try:
    # ── 1. All queries whose LATEST log status = 'done' ───────────────────────
    print("Fetching done queries …")
    with conn.cursor() as cur:
        cur.execute("""
            SELECT
                m.query_id,
                m.image_name,
                m.image_path,
                m.expression,
                m.image_width,
                m.image_height,
                m.batch
            FROM metadata_seg m
            INNER JOIN log_seg l1 ON l1.query_id = m.query_id
            INNER JOIN (
                SELECT query_id, MAX(id) AS max_id
                FROM log_seg
                GROUP BY query_id
            ) l2 ON l1.query_id = l2.query_id AND l1.id = l2.max_id
            WHERE l1.status = 'done'
            ORDER BY m.query_id
        """)
        meta_rows = cur.fetchall()

    total_done = len(meta_rows)
    print(f"  {total_done:,} done queries found")

    if total_done == 0:
        print("Nothing to export.")
        sys.exit(0)

    query_ids    = [int(r["query_id"]) for r in meta_rows]
    placeholders = ",".join(["%s"] * len(query_ids))

    # ── 2. All current masks for those queries ────────────────────────────────
    print("Fetching masks …")
    with conn.cursor() as cur:
        cur.execute(f"""
            SELECT query_id, mask_index, rle, bbox
            FROM masks_seg
            WHERE query_id IN ({placeholders})
            ORDER BY query_id, mask_index
        """, query_ids)
        mask_rows = cur.fetchall()

    # Group masks by query_id
    masks_by_qid = {}
    for mr in mask_rows:
        qid = int(mr["query_id"])
        rle  = json.loads(mr["rle"])  if isinstance(mr["rle"],  str) else (mr["rle"]  or {})
        bbox = json.loads(mr["bbox"]) if isinstance(mr["bbox"], str) and mr["bbox"] else None
        masks_by_qid.setdefault(qid, []).append({
            "mask_index": int(mr["mask_index"]),
            "rle":        rle,
            "bbox":       bbox,
        })

    total_masks = sum(len(v) for v in masks_by_qid.values())
    print(f"  {total_masks:,} masks fetched")

    # ── 3. Build output records ────────────────────────────────────────────────
    records = []
    for row in meta_rows:
        qid = int(row["query_id"])
        records.append({
            "query_id":     qid,
            "image_name":   row["image_name"],
            "image_path":   row["image_path"],
            "expression":   row["expression"],
            "image_width":  row["image_width"],
            "image_height": row["image_height"],
            "batch":        row["batch"],
            "masks":        masks_by_qid.get(qid, []),
        })

    # ── 4. Write output ────────────────────────────────────────────────────────
    print(f"Writing {OUT_FILE} …")
    with open(OUT_FILE, "w", encoding="utf-8") as f:
        json.dump(records, f, ensure_ascii=False)

    size_mb = os.path.getsize(OUT_FILE) / 1_048_576
    print(f"\n✅ Done.")
    print(f"   Records : {len(records):,}")
    print(f"   Masks   : {total_masks:,}")
    print(f"   File    : {OUT_FILE}")
    print(f"   Size    : {size_mb:.1f} MB")

finally:
    conn.close()
