#!/usr/bin/env python3
"""
Migrate box_app → agentic_seg_app.

Steps:
  1. Connect to Cloud SQL (using box_app as the initial DB).
  2. Create database agentic_seg_app if it does not exist.
  3. For each table, CREATE TABLE … LIKE then INSERT INTO … SELECT *.
"""
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn

SRC_DB = "box_app"
DST_DB = "agentic_seg_app"

TABLES = [
    "workers",
    "metadata_seg",
    "masks_seg",
    "batch_metadata_seg",
    "log_seg",
    "flags_seg",
    "batch_submissions_seg",
    "discussion_seg",
    "review_seg",
    "tags_seg",
]


def main():
    conn = make_conn(SRC_DB)
    try:
        with conn.cursor() as cur:
            # 1. Create destination database
            cur.execute(f"CREATE DATABASE IF NOT EXISTS `{DST_DB}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
            print(f"✅ Database `{DST_DB}` ready.")

            for table in TABLES:
                # 2. Check table exists in source
                cur.execute(
                    "SELECT COUNT(*) AS cnt FROM information_schema.TABLES "
                    "WHERE TABLE_SCHEMA=%s AND TABLE_NAME=%s",
                    (SRC_DB, table),
                )
                if not cur.fetchone()["cnt"]:
                    print(f"   ⚠️  {table} not found in {SRC_DB} — skipping.")
                    continue

                # 3. Create table in destination (same structure, including indexes)
                cur.execute(f"CREATE TABLE IF NOT EXISTS `{DST_DB}`.`{table}` LIKE `{SRC_DB}`.`{table}`")

                # 4. Copy data
                cur.execute(f"DELETE FROM `{DST_DB}`.`{table}`")          # idempotent re-runs
                cur.execute(f"INSERT INTO `{DST_DB}`.`{table}` SELECT * FROM `{SRC_DB}`.`{table}`")
                cur.execute(f"SELECT COUNT(*) AS n FROM `{DST_DB}`.`{table}`")
                n = cur.fetchone()["n"]
                print(f"   ✅ {table}: {n} rows copied.")

        conn.commit()
        print(f"\n🎉 Migration complete. All tables are now in `{DST_DB}`.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
