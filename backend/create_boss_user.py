#!/usr/bin/env python3
"""
Create or reset the boss account (run once from backend with DB access).

  username: boss_01
  password: boss_123  (stored in column password_hash as plain text, same as other workers)
  role:     boss  (same app access as admin; can accept/reject submitted batches)
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from utils import make_conn

USERNAME = "boss_01"
PASSWORD = "boss_123"
USER_ID = "boss_01"
ROLE = "boss"


def ensure_boss_in_role_enum(cur) -> None:
    """MySQL workers.role is often ENUM(...,'admin') without 'boss' — extend it once."""
    cur.execute(
        """
        SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workers' AND COLUMN_NAME = 'role'
        """
    )
    row = cur.fetchone()
    if not row:
        return
    col_type = (row.get("COLUMN_TYPE") or "").lower()
    if "enum(" not in col_type:
        return
    if "'boss'" in col_type:
        return
    cur.execute(
        """
        ALTER TABLE workers
        MODIFY COLUMN role ENUM('reviewer','supervisor','labeler','admin','boss') NOT NULL
        """
    )
    print("✅ Extended workers.role ENUM to include 'boss'.")


def main():
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            ensure_boss_in_role_enum(cur)
            cur.execute("SELECT username FROM workers WHERE username = %s", (USERNAME,))
            if cur.fetchone():
                cur.execute(
                    """
                    UPDATE workers
                    SET password_hash = %s, role = %s, user_id = %s
                    WHERE username = %s
                    """,
                    (PASSWORD, ROLE, USER_ID, USERNAME),
                )
                print(f"✅ Updated {USERNAME}: role={ROLE}, password set.")
            else:
                cur.execute(
                    """
                    INSERT INTO workers (user_id, username, password_hash, role)
                    VALUES (%s, %s, %s, %s)
                    """,
                    (USER_ID, USERNAME, PASSWORD, ROLE),
                )
                print(f"✅ Created {USERNAME}: user_id={USER_ID}, role={ROLE}.")
        conn.commit()
    finally:
        conn.close()


if __name__ == "__main__":
    main()
