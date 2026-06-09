#!/usr/bin/env python3
"""
Clean all segmentation tables for production.
Workers table is NOT touched.

Tables cleared:
  metadata_seg, masks_seg, batch_metadata_seg, log_seg,
  review_seg, discussion_seg, batch_submissions_seg, tags_seg
"""
import sys
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from utils import make_conn

TABLES = [
    "masks_seg",              # masks first (FK to metadata_seg)
    "log_seg",
    "review_seg",
    "discussion_seg",
    "batch_submissions_seg",
    "tags_seg",
    "batch_metadata_seg",
    "metadata_seg",           # metadata last
]

print("=" * 60)
print("  PRODUCTION CLEAN — all seg data will be deleted")
print("  Workers table will NOT be touched.")
print("=" * 60)
print()
print("Tables to be TRUNCATED:")
for t in TABLES:
    print(f"  ⚠  {t}")
print()

confirm = input("Type  YES  to confirm: ").strip()
if confirm != "YES":
    print("Aborted.")
    sys.exit(0)

print()
conn = make_conn()
try:
    with conn.cursor() as cur:
        cur.execute("SET FOREIGN_KEY_CHECKS = 0")
        for table in TABLES:
            cur.execute(f"TRUNCATE TABLE {table}")
            print(f"  ✅  {table} — truncated")
        cur.execute("SET FOREIGN_KEY_CHECKS = 1")
    conn.commit()
    print()
    print("All done. Ready for production.")
finally:
    conn.close()
