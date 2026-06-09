#!/usr/bin/env python3
"""
Create / migrate segmentation tables:
  metadata_seg, masks_seg, batch_metadata_seg, log_seg

Safe to run multiple times (CREATE TABLE IF NOT EXISTS).
Handles migration of old columns automatically.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from utils import make_conn

# ── DDL ───────────────────────────────────────────────────────────────────────

CREATE_METADATA_SEG = """
CREATE TABLE IF NOT EXISTS metadata_seg (
    query_id             INT           NOT NULL AUTO_INCREMENT,
    image_path           VARCHAR(1024) NOT NULL,
    image_name           VARCHAR(512)  NOT NULL,
    expression           TEXT          NOT NULL,
    vietnamese_expression TEXT          NULL,
    image_width          INT           NOT NULL DEFAULT 0,
    image_height         INT           NOT NULL DEFAULT 0,
    batch                INT           NOT NULL DEFAULT 0,
    created_at           TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (query_id),
    INDEX idx_batch (batch)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_MASKS_SEG = """
CREATE TABLE IF NOT EXISTS masks_seg (
    id          INT       NOT NULL AUTO_INCREMENT,
    query_id    INT       NOT NULL,
    mask_index  INT       NOT NULL,
    rle         TEXT      NOT NULL,
    bbox        TEXT      NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_query_mask (query_id, mask_index),
    INDEX idx_query_id (query_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_BATCH_METADATA_SEG = """
CREATE TABLE IF NOT EXISTS batch_metadata_seg (
    id          INT NOT NULL AUTO_INCREMENT,
    labeler_id  INT NOT NULL,
    batch       INT NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_labeler_batch (labeler_id, batch),
    INDEX idx_batch (batch)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_LOG_SEG = """
CREATE TABLE IF NOT EXISTS log_seg (
    id         INT         NOT NULL AUTO_INCREMENT,
    query_id   INT         NOT NULL,
    user_id    VARCHAR(64) NOT NULL,
    status     VARCHAR(32) NOT NULL,
    created_at TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_query (query_id),
    INDEX idx_user  (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_FLAGS_SEG = """
CREATE TABLE IF NOT EXISTS flags_seg (
    id         INT          NOT NULL AUTO_INCREMENT,
    query_id   INT          NOT NULL,
    user_id    VARCHAR(64)  NOT NULL,
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_query_user (query_id, user_id),
    INDEX idx_query (query_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_BATCH_SUBMISSIONS_SEG = """
CREATE TABLE IF NOT EXISTS batch_submissions_seg (
    id           INT          NOT NULL AUTO_INCREMENT,
    batch        INT          NOT NULL,
    status       VARCHAR(16)  NOT NULL,  -- submitted | accepted | rejected
    submitted_by VARCHAR(64)  NULL,
    decided_by   VARCHAR(64)  NULL,
    created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_batch (batch)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_DISCUSSION_SEG = """
CREATE TABLE IF NOT EXISTS discussion_seg (
    id         INT          NOT NULL AUTO_INCREMENT,
    query_id   INT          NOT NULL,
    user_id    VARCHAR(64)  NOT NULL,
    username   VARCHAR(128) NOT NULL,
    role       VARCHAR(32)  NOT NULL,
    message    TEXT         NOT NULL,
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_query (query_id),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_REVIEW_SEG = """
CREATE TABLE IF NOT EXISTS review_seg (
    id              INT          NOT NULL AUTO_INCREMENT,
    query_id        INT          NOT NULL,
    reviewer_id     VARCHAR(64)  NOT NULL,
    status          VARCHAR(16)  NOT NULL,   -- 'accept' | 'reject'
    comment         TEXT         NULL,
    created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_query_reviewer (query_id, reviewer_id),
    INDEX idx_query (query_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

CREATE_TAGS_SEG = """
CREATE TABLE IF NOT EXISTS tags_seg (
    id         INT          NOT NULL AUTO_INCREMENT,
    batch      INT          NOT NULL,
    tag        VARCHAR(128) NOT NULL,
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_batch_tag (batch, tag),
    INDEX idx_batch (batch)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
"""

# ── Migration helpers ─────────────────────────────────────────────────────────

def column_exists(cur, table: str, column: str) -> bool:
    cur.execute("""
        SELECT COUNT(*) AS cnt
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME   = %s
          AND COLUMN_NAME  = %s
    """, (table, column))
    row = cur.fetchone()
    return bool(row and int(row.get("cnt", 0)) > 0)


def migrate_metadata_seg(cur):
    """Rename / add / drop columns on metadata_seg to match new schema."""
    # Rename new_image_path → image_path if the old name still exists
    if column_exists(cur, "metadata_seg", "new_image_path") and \
       not column_exists(cur, "metadata_seg", "image_path"):
        cur.execute("""
            ALTER TABLE metadata_seg
            CHANGE COLUMN new_image_path image_path VARCHAR(1024) NOT NULL
        """)
        print("   ↔  Renamed new_image_path → image_path")

    # Drop legacy pred_rles if present
    if column_exists(cur, "metadata_seg", "pred_rles"):
        cur.execute("ALTER TABLE metadata_seg DROP COLUMN pred_rles")
        print("   🗑  Dropped pred_rles from metadata_seg")

    # Add vietnamese_expression if missing
    if not column_exists(cur, "metadata_seg", "vietnamese_expression"):
        cur.execute("""
            ALTER TABLE metadata_seg
            ADD COLUMN vietnamese_expression TEXT NULL
            AFTER expression
        """)
        print("   ➕ Added vietnamese_expression to metadata_seg")

    # Add created_at if missing
    if not column_exists(cur, "metadata_seg", "created_at"):
        cur.execute("""
            ALTER TABLE metadata_seg
            ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        """)
        print("   ➕ Added created_at to metadata_seg")

    # Ensure image_name is wide enough
    cur.execute("""
        ALTER TABLE metadata_seg
        MODIFY COLUMN image_name VARCHAR(512) NOT NULL
    """)


def migrate_masks_seg(cur):
    """Replace old per-field RLE columns with a single JSON rle column."""
    old_cols = ["rle_size_h", "rle_size_w", "rle_counts"]
    for col in old_cols:
        if column_exists(cur, "masks_seg", col):
            cur.execute(f"ALTER TABLE masks_seg DROP COLUMN {col}")
            print(f"   🗑  Dropped {col} from masks_seg")

    if not column_exists(cur, "masks_seg", "rle"):
        cur.execute("""
            ALTER TABLE masks_seg
            ADD COLUMN rle TEXT NOT NULL
            AFTER mask_index
        """)
        print("   ➕ Added rle to masks_seg")

    if not column_exists(cur, "masks_seg", "bbox"):
        cur.execute("""
            ALTER TABLE masks_seg
            ADD COLUMN bbox TEXT NULL
            AFTER rle
        """)
        print("   ➕ Added bbox to masks_seg")

    if not column_exists(cur, "masks_seg", "created_at"):
        cur.execute("""
            ALTER TABLE masks_seg
            ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        """)
        print("   ➕ Added created_at to masks_seg")


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(CREATE_METADATA_SEG)
            print("✅ metadata_seg — table ready")
            migrate_metadata_seg(cur)

            cur.execute(CREATE_MASKS_SEG)
            print("✅ masks_seg — table ready")
            migrate_masks_seg(cur)

            cur.execute(CREATE_BATCH_METADATA_SEG)
            print("✅ batch_metadata_seg — table ready")

            cur.execute(CREATE_LOG_SEG)
            print("✅ log_seg — table ready")

            cur.execute(CREATE_FLAGS_SEG)
            print("✅ flags_seg — table ready")

            cur.execute(CREATE_BATCH_SUBMISSIONS_SEG)
            print("✅ batch_submissions_seg — table ready")

            cur.execute(CREATE_DISCUSSION_SEG)
            print("✅ discussion_seg — table ready")

            cur.execute(CREATE_REVIEW_SEG)
            print("✅ review_seg — table ready")

            cur.execute(CREATE_TAGS_SEG)
            print("✅ tags_seg — table ready")

        conn.commit()
        print("All segmentation tables created / migrated.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
