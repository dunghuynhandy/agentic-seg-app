from fastapi import APIRouter, HTTPException, Depends, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import os
import math
import json
from typing import List

from auth import parse_token
from utils import make_conn
from roles import LABELING_QUERY

router = APIRouter(prefix="/labeling", tags=["Labeling"])
security = HTTPBearer()


def _labeler_review_outcome_for_batch_list(review_status, labeler_id_str: str) -> str:
    """Latest sup_review outcome for this labeler (aligned with frontend labelerOwnReviewOutcome)."""
    try:
        lid = int(str(labeler_id_str).strip())
    except ValueError:
        return "unreviewed"
    rs = (str(review_status).strip() if review_status is not None else "") or "unreviewed"
    if rs in ("accepted", "accepted_both"):
        return "accepted"
    if rs in ("rejected", "rejected_both"):
        return "rejected"
    if rs.startswith("accepted_labeler"):
        parts = rs.split(":", 1)
        if len(parts) < 2:
            return "unreviewed"
        try:
            chosen = int(parts[1].strip())
        except ValueError:
            return "unreviewed"
        return "accepted" if chosen == lid else "rejected"
    return "unreviewed"


@router.get("/get_metadata_batch_status")
def get_metadata_batch_status(creds: HTTPAuthorizationCredentials = Depends(security)):
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role = payload.get("role")

    if role != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access labeling items")

    conn = make_conn()
    try:
        with conn.cursor() as cur:

            # === Get user info ===
            cur.execute("""
                SELECT user_id, username, role 
                FROM workers 
                WHERE username=%s
            """, (username,))
            
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")

            user_id = user["user_id"]
            labeler_id = user_id.replace("labeler_", "")

            # === MAIN METADATA QUERY (now includes batch.status) ===
            cur.execute("""
                SELECT 
                    m.batch, 
                    m.query_id, 
                    COALESCE(q.status, 'undone') AS item_status,
                    bs.status AS batch_status,
                    COALESCE(sr.review_status, 'unreviewed') AS review_status
                FROM metadata_cr m
                JOIN batch_metadata_cr b 
                    ON m.batch = b.batch
                LEFT JOIN (
                    SELECT q1.query_id, q1.status
                    FROM query_logs_cr q1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS max_id
                        FROM query_logs_cr
                        WHERE user_id = %s
                        GROUP BY query_id
                    ) q2
                    ON q1.query_id = q2.query_id
                    AND q1.id = q2.max_id
                    WHERE q1.user_id = %s
                ) q ON m.query_id = q.query_id
                LEFT JOIN batch_cr bs
                    ON m.batch = bs.batch
                LEFT JOIN (
                    SELECT r1.query_id, r1.status AS review_status
                    FROM sup_review_cr r1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS max_id
                        FROM sup_review_cr
                        GROUP BY query_id
                    ) r2 ON r1.query_id = r2.query_id AND r1.id = r2.max_id
                ) sr ON m.query_id = sr.query_id
                WHERE b.labeler_id = %s;
            """,
                (user_id, user_id, labeler_id),
            )
            
            rows = cur.fetchall()

            # === TAG QUERY ===
            cur.execute("""
                SELECT batch, tag
                FROM tags_cr
                WHERE batch IN (
                    SELECT DISTINCT batch
                    FROM batch_metadata_cr
                    WHERE labeler_id = %s
                )
            """, (labeler_id,))
            tag_rows = cur.fetchall()

        # === Build tag map ===
        batch_tags = {}
        for row in tag_rows:
            batch = row["batch"]
            tag = row["tag"]
            batch_tags.setdefault(batch, []).append(tag)

        # === Build batch map ===
        with conn.cursor() as cur:
            cur.execute("""
                SELECT batch, status from lock_cr
            """)
            lock = cur.fetchall()

        if len(lock) > 0:
            batch_lock_dict = {item["batch"]: item["status"] for item in lock}
        else:
            batch_lock_dict = {}
            
            
        batch_map = {}
        for row in rows:
            batch_id = row["batch"]
            item_status = row["item_status"]
            batch_status = row["batch_status"] or "unknown"

            if batch_id not in batch_map:
                batch_map[batch_id] = {
                    "done": 0,
                    "undone": 0,
                    "skip": 0,
                    "batch_status": batch_status,
                    "lock": batch_lock_dict.get(batch_id, "unlocked"),
                    "review_accepted": 0,
                    "review_rejected": 0,
                    "review_unreviewed": 0,
                }

            batch_map[batch_id][item_status] += 1
            ro = _labeler_review_outcome_for_batch_list(
                row.get("review_status"), labeler_id
            )
            batch_map[batch_id][f"review_{ro}"] += 1

        # === Format metadata objects ===
        batch_statuses = []
        for batch_id, counts in batch_map.items():
            ra = counts.get("review_accepted", 0)
            rr = counts.get("review_rejected", 0)
            decided = ra + rr
            accept_rate = round(100 * ra / decided) if decided > 0 else None
            batch_statuses.append({
                "batch_id": batch_id,
                "done": counts["done"],
                "skip": counts["skip"],
                "undone": counts["undone"],
                "tags": batch_tags.get(batch_id, []),
                "batch_status": counts["batch_status"],
                "lock": counts["lock"],
                "review_accepted": ra,
                "review_rejected": rr,
                "review_unreviewed": counts.get("review_unreviewed", 0),
                "accept_rate": accept_rate,
            })

        # === Calculate totals ===
        total_done = sum(b["done"] for b in batch_statuses)
        total_skip = sum(b["skip"] for b in batch_statuses)
        total_undone = sum(b["undone"] for b in batch_statuses)
        total_r_acc = sum(b["review_accepted"] for b in batch_statuses)
        total_r_rej = sum(b["review_rejected"] for b in batch_statuses)
        total_r_un = sum(b["review_unreviewed"] for b in batch_statuses)
        total_decided = total_r_acc + total_r_rej
        overall_accept_rate = (
            round(100 * total_r_acc / total_decided) if total_decided > 0 else None
        )

        overal_process = {
            "done": total_done,
            "skip": total_skip,
            "undone": total_undone,
            "review_accepted": total_r_acc,
            "review_rejected": total_r_rej,
            "review_unreviewed": total_r_un,
            "accept_rate": overall_accept_rate,
        }

        return {
            "metadata": batch_statuses,
            "user": user_id,
            "overal_process": overal_process
        }

    finally:
        conn.close()



@router.get("/get_metadata/{batch_id}")
def get_labeling_items(
    batch_id,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role = payload.get("role")
    batch_id = int(batch_id)

    if role != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access labeling items")

    conn = make_conn()
    try:
        # 1) Resolve user and ensure this batch belongs to this labeler
        with conn.cursor() as cursor:
            cursor.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cursor.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id = user["user_id"]
        labeler_id = user_id.replace("labeler_", "")
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT 1 FROM batch_metadata_cr WHERE batch = %s AND labeler_id = %s",
                (batch_id, labeler_id),
            )
            if not cursor.fetchone():
                raise HTTPException(
                    status_code=403,
                    detail="Forbidden: this batch is not assigned to you",
                )

        # 2) Single query: metadata + latest label status + latest review (no pandas, no extra round-trips)
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT
                    m.image_name,
                    m.guide_image,
                    NULL AS query,
                    m.query_id,
                    NULL AS query_vietnamese,
                    COALESCE(q.status, 'undone') AS status,
                    COALESCE(r.viewer, '') AS viewer,
                    COALESCE(r.status, 'unreviewed') AS review_status,
                    COALESCE(r.comment, '') AS comment
                FROM metadata_cr m
                LEFT JOIN (
                    SELECT q1.query_id, q1.status
                    FROM query_logs_cr q1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS max_id
                        FROM query_logs_cr
                        WHERE user_id = %s
                        GROUP BY query_id
                    ) q2 ON q1.query_id = q2.query_id AND q1.id = q2.max_id
                    WHERE q1.user_id = %s
                ) q ON m.query_id = q.query_id
                LEFT JOIN (
                    SELECT r1.query_id, r1.viewer, r1.status, r1.comment
                    FROM sup_review_cr r1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS max_id
                        FROM sup_review_cr
                        GROUP BY query_id
                    ) r2 ON r1.query_id = r2.query_id AND r1.id = r2.max_id
                ) r ON m.query_id = r.query_id
                WHERE m.batch = %s
                """,
                (user_id, user_id, batch_id),
            )
            metadata = cursor.fetchall()

        # 3) Lock for this batch only (one row)
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT status FROM lock_cr WHERE batch = %s LIMIT 1",
                (batch_id,),
            )
            row = cursor.fetchone()
        lock = row["status"] if row else "unlocked"

        # 4) Boxes for this batch — only this labeler's rows (same account as query_logs)
        with conn.cursor() as cursor:
            try:
                cursor.execute(
                    """
                    SELECT b.query_id, b.id, b.box, b.action
                    FROM boxes b
                    INNER JOIN metadata_cr m ON b.query_id = m.query_id AND m.batch = %s
                    WHERE b.user_id = %s
                    ORDER BY b.query_id, b.id
                    """,
                    (batch_id, user_id),
                )
                box_rows = cursor.fetchall()
            except Exception:
                cursor.execute(
                    """
                    SELECT b.query_id, b.id, b.box, b.action
                    FROM boxes b
                    INNER JOIN metadata_cr m ON b.query_id = m.query_id AND m.batch = %s
                    ORDER BY b.query_id, b.id
                    """,
                    (batch_id,),
                )
                box_rows = cursor.fetchall()

        boxes_by_query = {}
        seen_per_query = {}
        for row in box_rows:
            qid = int(row["query_id"])
            row_id = row["id"]
            if qid not in seen_per_query:
                seen_per_query[qid] = set()
            if row_id in seen_per_query[qid]:
                continue
            seen_per_query[qid].add(row_id)
            name = row.get("action") or str(row_id)
            box_val = row["box"]
            if isinstance(box_val, str):
                try:
                    box_val = json.loads(box_val)
                except Exception:
                    box_val = {}
            boxes_by_query.setdefault(qid, []).append({"name": name, "box": box_val})

        # Normalize metadata rows to plain dicts (cursor may return different types)
        metadata = [dict(r) for r in metadata]

        return {
            "metadata": metadata,
            "user": user_id,
            "batch": batch_id,
            "lock": lock,
            "boxes_by_query": boxes_by_query,
        }
    finally:
        conn.close()


@router.get("/get_single_query/{query_id}")
def get_single_query(
    query_id: int,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Single-query page: metadata, review comment, boxes. Labelers only if query is in their batches."""
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role = payload.get("role")

    if role not in LABELING_QUERY:
        raise HTTPException(status_code=403, detail="Unauthorized role")

    conn = make_conn()
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cursor.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id = user["user_id"]

        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT query_id, image_name, batch, guide_image FROM metadata_cr WHERE query_id = %s LIMIT 1",
                (query_id,),
            )
            row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Query not found")

        if role == "labeler":
            labeler_id = str(user_id).replace("labeler_", "")
            with conn.cursor() as cursor:
                cursor.execute(
                    "SELECT 1 FROM batch_metadata_cr b JOIN metadata_cr m ON m.batch = b.batch AND m.query_id = %s WHERE b.labeler_id = %s",
                    (query_id, labeler_id),
                )
                if not cursor.fetchone():
                    raise HTTPException(status_code=403, detail="This query is not assigned to you")

        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT r.query_id, r.comment, r.viewer, r.status
                FROM sup_review_cr r
                INNER JOIN (SELECT query_id, MAX(id) AS mid FROM sup_review_cr GROUP BY query_id) r2
                    ON r.query_id = r2.query_id AND r.id = r2.mid
                WHERE r.query_id = %s
                """,
                (query_id,),
            )
            review = cursor.fetchone()

        with conn.cursor() as cursor:
            if role == "labeler":
                try:
                    cursor.execute(
                        "SELECT id, box, action FROM boxes WHERE query_id = %s AND user_id = %s ORDER BY id",
                        (query_id, user_id),
                    )
                    box_rows = cursor.fetchall()
                except Exception:
                    cursor.execute(
                        "SELECT id, box, action FROM boxes WHERE query_id = %s ORDER BY id",
                        (query_id,),
                    )
                    box_rows = cursor.fetchall()
            else:
                cursor.execute(
                    "SELECT id, box, action FROM boxes WHERE query_id = %s ORDER BY id",
                    (query_id,),
                )
                box_rows = cursor.fetchall()

        boxes_out = []
        seen = set()
        for r in box_rows:
            rid = r["id"]
            if rid in seen:
                continue
            seen.add(rid)
            name = r.get("action") or str(rid)
            b = r["box"]
            if isinstance(b, str):
                try:
                    b = json.loads(b)
                except Exception:
                    b = {}
            boxes_out.append({"name": name, "box": b})

        metadata = dict(row)
        metadata["comment"] = (review["comment"] or "") if review else ""
        metadata["viewer"] = (review["viewer"] or "") if review else ""
        metadata["review_status"] = (review["status"] or "unreviewed") if review else "unreviewed"

        return {
            "metadata": metadata,
            "user": user_id,
            "boxes": boxes_out,
        }
    finally:
        conn.close()


@router.get("/get_boxes")
def get_boxes(
    query_id: int = Query(..., alias="query_id"),
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Return boxes for a query (labeling only). Only this labeler's boxes."""
    if creds is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    payload = parse_token(creds.credentials)
    if payload.get("role") != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access")
    username = payload.get("sub")
    conn = make_conn()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT user_id FROM workers WHERE username = %s", (username,)
            )
            user = cursor.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        uid = user["user_id"]
        with conn.cursor() as cursor:
            try:
                cursor.execute(
                    "SELECT id, box, action FROM boxes WHERE query_id = %s AND user_id = %s ORDER BY id",
                    (query_id, uid),
                )
                rows = cursor.fetchall()
            except Exception:
                cursor.execute(
                    "SELECT id, box, action FROM boxes WHERE query_id = %s ORDER BY id",
                    (query_id,),
                )
                rows = cursor.fetchall()
        seen_ids = set()
        out = []
        for row in rows:
            row_id = row["id"]
            if row_id in seen_ids:
                continue
            seen_ids.add(row_id)
            name = row.get("action") or str(row_id)
            box_val = row["box"]
            if isinstance(box_val, str):
                try:
                    box_val = json.loads(box_val)
                except Exception:
                    box_val = {}
            out.append({"name": name, "box": box_val})
        return {"boxes": out}
    finally:
        conn.close()

