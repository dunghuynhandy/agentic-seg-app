#!/usr/bin/env python3
"""
Push image paths from image.csv to GCP Cloud SQL table metadata_cr.
- image_path and image_name are set to the same value (from CSV image_name column).
- Batches of 100 images per batch_id.
- guide_image from CSV is inserted; level left NULL.
- After each batch, assign that batch to a labeler in batch_metadata_cr (10 labelers, ids 1..10, cycling).
"""
import csv
import os
import sys

# Run from backend or project root
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn

CSV_PATH = os.path.join(os.path.dirname(__file__), "..", "image.csv")
BATCH_SIZE = 100
NUM_LABELERS = 10  # labeler_id 1..10
MAX_IMAGE_PATH = 512
MAX_IMAGE_NAME = 255


def labeler_for_batch(batch_id: int) -> int:
    """Cycle batch -> labeler 1..NUM_LABELERS."""
    return ((batch_id - 1) % NUM_LABELERS) + 1


def main():
    if not os.path.isfile(CSV_PATH):
        print(f"❌ CSV not found: {CSV_PATH}")
        sys.exit(1)

    rows = []
    with open(CSV_PATH, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            image_name = (row.get("image_name") or "").strip()
            guide_image = (row.get("guide_image") or "").strip()
            if not image_name:
                continue
            rows.append({"image_name": image_name, "guide_image": guide_image})

    print(f"📄 Read {len(rows)} rows from {CSV_PATH}")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            insert_meta = """
                INSERT INTO metadata_cr (image_path, image_name, batch, guide_image)
                VALUES (%s, %s, %s, %s)
            """
            insert_batch_labeler = """
                INSERT INTO batch_metadata_cr (labeler_id, batch)
                VALUES (%s, %s)
            """
            batch_id = 1
            count_in_batch = 0
            inserted = 0
            for r in rows:
                path_val = r["image_name"][:MAX_IMAGE_PATH]
                name_val = r["image_name"][:MAX_IMAGE_NAME]
                guide_val = r["guide_image"][:MAX_IMAGE_PATH] if r["guide_image"] else None
                cur.execute(insert_meta, (path_val, name_val, batch_id, guide_val))
                inserted += 1
                count_in_batch += 1
                if count_in_batch >= BATCH_SIZE:
                    # Assign this batch to a labeler (1..NUM_LABELERS)
                    labeler_id = labeler_for_batch(batch_id)
                    cur.execute(insert_batch_labeler, (labeler_id, batch_id))
                    batch_id += 1
                    count_in_batch = 0
            # Last batch may have < BATCH_SIZE; assign it too
            if count_in_batch > 0:
                labeler_id = labeler_for_batch(batch_id)
                cur.execute(insert_batch_labeler, (labeler_id, batch_id))
            conn.commit()
        print(f"✅ Inserted {inserted} rows into metadata_cr (batches 1–{batch_id}).")
        print(f"✅ Assigned all batches to labelers 1–{NUM_LABELERS} in batch_metadata_cr.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
