#!/usr/bin/env python3
"""
Push image paths from image.csv to GCP Cloud SQL table metadata_cr.
- image_path and image_name are set to the same value (from CSV image_name column).
- Batches of 100 images per batch_id.
- guide_image from CSV is inserted; level left NULL.
- After each batch, assign that batch to a labeler in batch_metadata_cr (10 labelers, ids 1..10, cycling).

Before inserting, exports full snapshots of metadata_cr and batch_metadata_cr to:
  backend/backups/backup_metadata_cr_YYYY-MM-DD.csv
  backend/backups/backup_batch_metadata_cr_YYYY-MM-DD.csv

New rows use batch numbers continuing after COALESCE(MAX(batch), 0) in metadata_cr
(i.e. first new batch = max_existing + 1).
"""
import csv
import os
import sys
from datetime import date

# Run from backend or project root
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn

CSV_PATH = os.path.join(os.path.dirname(__file__), "..", "image.csv")
BACKUP_DIR = os.path.join(os.path.dirname(__file__), "backups")
BATCH_SIZE = 100
NUM_LABELERS = 10  # labeler_id 1..10
MAX_IMAGE_PATH = 512
MAX_IMAGE_NAME = 255

_BACKUP_TABLES = frozenset({"metadata_cr", "batch_metadata_cr"})


def labeler_for_batch(batch_id: int) -> int:
    """Cycle batch -> labeler 1..NUM_LABELERS."""
    return ((batch_id - 1) % NUM_LABELERS) + 1


def export_table_to_csv(cur, table: str, out_path: str) -> int:
    """Dump all rows from table to UTF-8 CSV. Returns row count written."""
    if table not in _BACKUP_TABLES:
        raise ValueError(f"Invalid table: {table}")
    cur.execute(f"SELECT * FROM {table}")
    rows = cur.fetchall()
    if not rows:
        cur.execute(f"SELECT * FROM {table} LIMIT 0")
        colnames = [d[0] for d in cur.description]
        os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
        with open(out_path, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(colnames)
        return 0
    colnames = list(rows[0].keys())
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    with open(out_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=colnames, extrasaction="ignore")
        w.writeheader()
        for row in rows:
            w.writerow({k: row.get(k) for k in colnames})
    return len(rows)


def backup_tables(conn) -> tuple[str, str]:
    """Write today's CSV backups; returns (metadata_path, batch_metadata_path)."""
    today = date.today().isoformat()
    os.makedirs(BACKUP_DIR, exist_ok=True)
    meta_path = os.path.join(BACKUP_DIR, f"backup_metadata_cr_{today}.csv")
    batch_path = os.path.join(BACKUP_DIR, f"backup_batch_metadata_cr_{today}.csv")
    with conn.cursor() as cur:
        n_meta = export_table_to_csv(cur, "metadata_cr", meta_path)
        n_batch = export_table_to_csv(cur, "batch_metadata_cr", batch_path)
    print(f"💾 Backup metadata_cr: {meta_path} ({n_meta} rows)")
    print(f"💾 Backup batch_metadata_cr: {batch_path} ({n_batch} rows)")
    return meta_path, batch_path


def next_batch_id_after_max(cur) -> int:
    """First batch number to use for new inserts (1 if table empty)."""
    cur.execute("SELECT COALESCE(MAX(batch), 0) AS m FROM metadata_cr")
    row = cur.fetchone()
    m = int(row["m"] if row and row.get("m") is not None else 0)
    return m + 1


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
        backup_tables(conn)

        with conn.cursor() as cur:
            batch_id = next_batch_id_after_max(cur)
            batch_start = batch_id
            print(f"📦 Starting new batches at batch = {batch_start} (after existing MAX)")

            insert_meta = """
                INSERT INTO metadata_cr (image_path, image_name, batch, guide_image)
                VALUES (%s, %s, %s, %s)
            """
            insert_batch_labeler = """
                INSERT INTO batch_metadata_cr (labeler_id, batch)
                VALUES (%s, %s)
            """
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
                    labeler_id = labeler_for_batch(batch_id)
                    cur.execute(insert_batch_labeler, (labeler_id, batch_id))
                    batch_id += 1
                    count_in_batch = 0
            if count_in_batch > 0:
                labeler_id = labeler_for_batch(batch_id)
                cur.execute(insert_batch_labeler, (labeler_id, batch_id))
            batch_end = batch_id
            conn.commit()

        print(f"✅ Inserted {inserted} rows into metadata_cr (batches {batch_start}–{batch_end}).")
        print(f"✅ Assigned new batches to labelers 1–{NUM_LABELERS} (cycling) in batch_metadata_cr.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
