#!/usr/bin/env python3
"""
Rebuild batch_metadata_cr after changing NUM_LABELERS (e.g. 50 → 10).

Safe workflow when metadata_cr is already populated:
  1. DELETE all rows in batch_metadata_cr (this script does that).
  2. Re-insert one (labeler_id, batch) per distinct batch in metadata_cr,
     using the same cycling rule as push_metadata.py.

Do NOT re-run push_metadata.py — that would duplicate every row in metadata_cr.

Usage (from backend dir, with DB env/credentials set like push_metadata.py):
  python rebuild_batch_metadata_cr.py

Optional dry-run (no delete, no insert):
  python rebuild_batch_metadata_cr.py --dry-run
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn

# Keep in sync with push_metadata.py / push_image_csv_to_metadata_cr.py
NUM_LABELERS = 10


def labeler_for_batch(batch_id: int) -> int:
    return ((int(batch_id) - 1) % NUM_LABELERS) + 1


def main():
    parser = argparse.ArgumentParser(description="Rebuild batch_metadata_cr from metadata_cr batches.")
    parser.add_argument("--dry-run", action="store_true", help="Print planned actions only")
    args = parser.parse_args()

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT DISTINCT batch FROM metadata_cr ORDER BY batch ASC"
            )
            rows = cur.fetchall()
            batches = [int(r["batch"]) for r in rows]

        if not batches:
            print("❌ No batches found in metadata_cr. Nothing to do.")
            return

        print(f"📋 Found {len(batches)} distinct batches in metadata_cr: {batches[0]} … {batches[-1]}")

        planned = [(labeler_for_batch(b), b) for b in batches]
        for lid, bid in planned[:5]:
            print(f"   example: batch {bid} → labeler_id {lid}")
        if len(planned) > 5:
            print(f"   … ({len(planned) - 5} more)")

        if args.dry_run:
            print("🔸 Dry run: no DELETE, no INSERT.")
            return

        with conn.cursor() as cur:
            cur.execute("DELETE FROM batch_metadata_cr")
            deleted = cur.rowcount
            print(f"🗑️  Deleted {deleted} row(s) from batch_metadata_cr.")

            insert_sql = """
                INSERT INTO batch_metadata_cr (labeler_id, batch)
                VALUES (%s, %s)
            """
            for labeler_id, batch_id in planned:
                cur.execute(insert_sql, (labeler_id, batch_id))

            conn.commit()

        print(f"✅ Inserted {len(planned)} row(s) into batch_metadata_cr (labelers 1–{NUM_LABELERS}, cycling).")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
