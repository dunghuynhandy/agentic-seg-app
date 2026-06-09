from fastapi import APIRouter, HTTPException, Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from collections import defaultdict
import json

from auth import parse_token
from utils import make_conn
from roles import SUPERVISOR_SCOPE, ADMIN_LIKE

router = APIRouter(prefix="/seg_labeling", tags=["SegLabeling"])
security = HTTPBearer()


# ── batch status list ─────────────────────────────────────────────────────────

@router.get("/get_metadata_batch_status")
def get_seg_batch_status(creds: HTTPAuthorizationCredentials = Depends(security)):
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role     = payload.get("role")

    if role != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id    = user["user_id"]
        labeler_id = user_id.replace("labeler_", "")

        with conn.cursor() as cur:
            cur.execute("""
                SELECT
                    m.batch,
                    m.query_id,
                    COALESCE(q.status, 'undone') AS item_status
                FROM metadata_seg m
                JOIN batch_metadata_seg b ON m.batch = b.batch
                LEFT JOIN (
                    SELECT l1.query_id, l1.status
                    FROM log_seg l1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS max_id
                        FROM log_seg
                        WHERE user_id = %s
                        GROUP BY query_id
                    ) l2 ON l1.query_id = l2.query_id AND l1.id = l2.max_id
                    WHERE l1.user_id = %s
                ) q ON m.query_id = q.query_id
                WHERE b.labeler_id = %s
            """, (user_id, user_id, labeler_id))
            rows = cur.fetchall()

        batch_map = {}
        for row in rows:
            bid    = row["batch"]
            status = row["item_status"]
            if bid not in batch_map:
                batch_map[bid] = {"done": 0, "undone": 0, "skip": 0, "defer": 0}
            batch_map[bid][status] += 1

        # Fetch tags for all batches of this labeler
        batch_ids = list(batch_map.keys())
        tags_map: dict[int, list] = {bid: [] for bid in batch_ids}
        if batch_ids:
            placeholders = ",".join(["%s"] * len(batch_ids))
            with conn.cursor() as cur:
                cur.execute(
                    f"SELECT batch, tag FROM tags_seg WHERE batch IN ({placeholders}) ORDER BY batch, id",
                    batch_ids,
                )
                for row in cur.fetchall():
                    tags_map[int(row["batch"])].append(row["tag"])

        batch_statuses = [
            {
                "batch_id": bid,
                "done":     c["done"],
                "skip":     c["skip"],
                "undone":   c["undone"],
                "defer":    c["defer"],
                "tags":     tags_map.get(bid, []),
            }
            for bid, c in batch_map.items()
        ]

        return {
            "metadata": batch_statuses,
            "user": user_id,
            "overal_process": {
                "done":   sum(b["done"]   for b in batch_statuses),
                "skip":   sum(b["skip"]   for b in batch_statuses),
                "undone": sum(b["undone"] for b in batch_statuses),
                "defer":  sum(b["defer"]  for b in batch_statuses),
            },
        }
    finally:
        conn.close()


# ── per-batch metadata + masks ────────────────────────────────────────────────

@router.get("/get_metadata/{batch_id}")
def get_seg_labeling_items(
    batch_id: int,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role     = payload.get("role")

    is_supervisor = role in ("supervisor", "admin", "boss", "reviewer")
    is_boss_admin = role in ("admin", "boss")
    if role != "labeler" and not is_supervisor:
        raise HTTPException(status_code=403, detail="Access denied")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id    = user["user_id"]
        labeler_id = user_id.replace("labeler_", "")

        # Check batch submission status — submitted/accepted batches are locked to labelers/supervisors
        with conn.cursor() as cur:
            cur.execute(
                "SELECT status FROM batch_submissions_seg WHERE batch = %s",
                (batch_id,),
            )
            sub_row = cur.fetchone()
        batch_status = sub_row["status"] if sub_row else None
        if batch_status in ("submitted", "accepted") and not is_boss_admin:
            raise HTTPException(status_code=403, detail=f"Batch is {batch_status} and locked")

        # Labelers: check the batch is assigned to them; supervisors can review any batch
        if not is_supervisor:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT 1 FROM batch_metadata_seg WHERE batch = %s AND labeler_id = %s",
                    (batch_id, labeler_id),
                )
                if not cur.fetchone():
                    raise HTTPException(status_code=403, detail="Forbidden: batch not assigned to you")

        # Metadata rows + latest labeling status + flag state
        # Supervisors see the labeler's logs (any user); labelers see only their own
        with conn.cursor() as cur:
            if is_supervisor:
                cur.execute("""
                    SELECT
                        m.query_id,
                        m.image_path,
                        m.image_name,
                        m.expression,
                        m.vietnamese_expression,
                        m.image_width,
                        m.image_height,
                        COALESCE(q.status, 'undone') AS status,
                        IF(f.query_id IS NOT NULL, 1, 0) AS is_flagged
                    FROM metadata_seg m
                    LEFT JOIN (
                        SELECT l1.query_id, l1.status
                        FROM log_seg l1
                        INNER JOIN (
                            SELECT query_id, MAX(id) AS max_id
                            FROM log_seg
                            GROUP BY query_id
                        ) l2 ON l1.query_id = l2.query_id AND l1.id = l2.max_id
                    ) q ON m.query_id = q.query_id
                    LEFT JOIN flags_seg f ON f.query_id = m.query_id AND f.user_id = %s
                    WHERE m.batch = %s
                    ORDER BY m.query_id
                """, (user_id, batch_id,))
            else:
                cur.execute("""
                    SELECT
                        m.query_id,
                        m.image_path,
                        m.image_name,
                        m.expression,
                        m.vietnamese_expression,
                        m.image_width,
                        m.image_height,
                        COALESCE(q.status, 'undone') AS status,
                        r.status AS review_status,
                        IF(f.query_id IS NOT NULL, 1, 0) AS is_flagged
                    FROM metadata_seg m
                    LEFT JOIN (
                        SELECT l1.query_id, l1.status
                        FROM log_seg l1
                        INNER JOIN (
                            SELECT query_id, MAX(id) AS max_id
                            FROM log_seg
                            WHERE user_id = %s
                            GROUP BY query_id
                        ) l2 ON l1.query_id = l2.query_id AND l1.id = l2.max_id
                        WHERE l1.user_id = %s
                    ) q ON m.query_id = q.query_id
                    LEFT JOIN (
                        SELECT r1.query_id, r1.status, r1.comment, r1.reviewer_id
                        FROM review_seg r1
                        INNER JOIN (
                            SELECT query_id, MAX(id) AS max_id
                            FROM review_seg GROUP BY query_id
                        ) r2 ON r1.query_id = r2.query_id AND r1.id = r2.max_id
                    ) r ON r.query_id = m.query_id
                    LEFT JOIN flags_seg f ON f.query_id = m.query_id AND f.user_id = %s
                    WHERE m.batch = %s
                    ORDER BY m.query_id
                """, (user_id, user_id, user_id, batch_id))
            meta_rows = cur.fetchall()

        if not meta_rows:
            return {"metadata": [], "user": user_id, "batch": batch_id}

        query_ids    = [int(r["query_id"]) for r in meta_rows]
        placeholders = ",".join(["%s"] * len(query_ids))

        # Fetch all masks for this batch in one query
        with conn.cursor() as cur:
            cur.execute(f"""
                SELECT query_id, mask_index, rle, bbox
                FROM masks_seg
                WHERE query_id IN ({placeholders})
                ORDER BY query_id, mask_index
            """, query_ids)
            mask_rows = cur.fetchall()

        # Group masks by query_id — each item: {rle: {size,counts}, bbox: [...], mask_index: int}
        masks_by_query: dict[int, list] = defaultdict(list)
        for mr in mask_rows:
            qid      = int(mr["query_id"])
            rle_raw  = mr["rle"]
            bbox_raw = mr["bbox"]
            rle  = json.loads(rle_raw)  if isinstance(rle_raw,  str) else (rle_raw  or {})
            bbox = json.loads(bbox_raw) if isinstance(bbox_raw, str) and bbox_raw else None
            masks_by_query[qid].append({
                "rle":        rle,
                "bbox":       bbox,
                "mask_index": int(mr["mask_index"]),
            })

        def _bbox_sort_key(m):
            """Sort key: centroid y first (top→bottom), then centroid x (left→right)."""
            bbox = m.get("bbox")
            if not bbox or len(bbox) < 4:
                return (float("inf"), float("inf"))
            x, y, w, h = bbox
            return (y + h / 2, x + w / 2)

        # Sort each mask list top-left → bottom-right before attaching to response
        for qid in masks_by_query:
            masks_by_query[qid].sort(key=_bbox_sort_key)

        # For supervisors: latest review per query (pick highest id = most recent)
        review_map: dict[int, dict] = {}
        if is_supervisor and query_ids:
            with conn.cursor() as cur:
                cur.execute(f"""
                    SELECT r1.query_id, r1.reviewer_id, r1.status, r1.comment
                    FROM review_seg r1
                    INNER JOIN (
                        SELECT query_id, MAX(created_at) AS max_ts
                        FROM review_seg
                        WHERE query_id IN ({placeholders})
                        GROUP BY query_id
                    ) r2 ON r1.query_id = r2.query_id AND r1.created_at = r2.max_ts
                """, query_ids)
                for rv in cur.fetchall():
                    review_map[int(rv["query_id"])] = {
                        "review_status":  rv["status"],
                        "review_comment": rv["comment"],
                        "reviewer_id":    rv["reviewer_id"],
                    }

        # Build response items
        metadata = []
        for row in meta_rows:
            r   = dict(row)
            qid = int(r["query_id"])
            r["rles"] = masks_by_query.get(qid, [])
            if is_supervisor:
                rv = review_map.get(qid, {})
                r["review_status"]  = rv.get("review_status")
                r["review_comment"] = rv.get("review_comment")
                r["reviewer_id"]    = rv.get("reviewer_id")
            metadata.append(r)

        return {"metadata": metadata, "user": user_id, "batch": batch_id}

    finally:
        conn.close()


# ── supervisor review (accept / reject) ──────────────────────────────────────

class ReviewRequest(BaseModel):
    query_id: int
    status:   str          # "accept" | "reject"
    comment:  str = ""


@router.post("/submit_review")
def submit_review(
    req: ReviewRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload  = parse_token(creds.credentials)
    username = payload.get("sub")
    role     = payload.get("role")

    if role not in ("supervisor", "admin", "boss", "reviewer"):
        raise HTTPException(status_code=403, detail="Supervisor access required")
    if req.status not in ("accept", "reject"):
        raise HTTPException(status_code=400, detail="status must be accept or reject")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        reviewer_id = user["user_id"]

        with conn.cursor() as cur:
            cur.execute("""
                INSERT INTO review_seg (query_id, reviewer_id, status, comment)
                VALUES (%s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    status    = VALUES(status),
                    comment   = VALUES(comment),
                    reviewer_id = VALUES(reviewer_id),
                    created_at = CURRENT_TIMESTAMP
            """, (req.query_id, reviewer_id, req.status, req.comment))
        conn.commit()
        return {"ok": True}
    finally:
        conn.close()


# ── delete a single mask ─────────────────────────────────────────────────────

class DeleteMaskRequest(BaseModel):
    query_id:   int
    mask_index: int


@router.delete("/delete_mask")
def delete_mask(
    req: DeleteMaskRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    role    = payload.get("role")

    if role != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM masks_seg WHERE query_id = %s AND mask_index = %s",
                (req.query_id, req.mask_index),
            )
        conn.commit()
        return {"ok": True, "deleted": cur.rowcount}
    finally:
        conn.close()


class DeleteAllMasksRequest(BaseModel):
    query_id: int


@router.delete("/delete_all_masks")
def delete_all_masks(
    req: DeleteAllMasksRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    role    = payload.get("role")

    if role != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM masks_seg WHERE query_id = %s", (req.query_id,))
        conn.commit()
        return {"ok": True, "deleted": cur.rowcount}
    finally:
        conn.close()


# ── log a label action (done / skip) ─────────────────────────────────────────

class SegQueryLogRequest(BaseModel):
    query_id: int
    status:   str   # "done" | "skip"
    batch_id: int


@router.post("/query_log")
def seg_query_log(
    req: SegQueryLogRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role     = payload.get("role")

    if role != "labeler":
        raise HTTPException(status_code=403, detail="Only labelers can access")

    if req.status not in ("done", "skip", "defer"):
        raise HTTPException(status_code=400, detail="status must be 'done', 'skip' or 'defer'")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id = user["user_id"]

        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO log_seg (query_id, user_id, status) VALUES (%s, %s, %s)",
                (req.query_id, user_id, req.status),
            )
        conn.commit()
        return {"ok": True}
    finally:
        conn.close()


# ── Supervisor / admin: all-labeler batch status ──────────────────────────────

@router.get("/sup/batch_overview")
def sup_batch_overview(creds: HTTPAuthorizationCredentials = Depends(security)):
    """Return progress stats for every seg batch across all labelers."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Supervisor access required")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT
                    b.batch,
                    b.labeler_id,
                    w.username,
                    COUNT(m.query_id)                                        AS total,
                    SUM(CASE WHEN q.status = 'done'   THEN 1 ELSE 0 END)    AS done,
                    SUM(CASE WHEN q.status = 'skip'   THEN 1 ELSE 0 END)    AS skip,
                    SUM(CASE WHEN q.status = 'defer'  THEN 1 ELSE 0 END)    AS defer,
                    SUM(CASE WHEN q.status IS NULL     THEN 1 ELSE 0 END)    AS undone,
                    SUM(CASE WHEN r.status = 'accept'  THEN 1 ELSE 0 END)    AS accepted,
                    SUM(CASE WHEN r.status = 'reject'  THEN 1 ELSE 0 END)    AS rejected,
                    SUM(CASE WHEN r.status IS NOT NULL  THEN 1 ELSE 0 END)   AS reviewed,
                    bs.status                                                  AS batch_status,
                    bs.submitted_by,
                    bs.decided_by,
                    (SELECT GROUP_CONCAT(t.tag ORDER BY t.id SEPARATOR ',')
                     FROM tags_seg t WHERE t.batch = b.batch)                  AS tags
                FROM batch_metadata_seg b
                JOIN metadata_seg m ON m.batch = b.batch
                LEFT JOIN (
                    SELECT l1.query_id, l1.status
                    FROM log_seg l1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS max_id FROM log_seg GROUP BY query_id
                    ) l2 ON l1.query_id = l2.query_id AND l1.id = l2.max_id
                ) q ON m.query_id = q.query_id
                LEFT JOIN (
                    SELECT r1.query_id, r1.status
                    FROM review_seg r1
                    INNER JOIN (
                        SELECT query_id, MAX(created_at) AS max_ts
                        FROM review_seg GROUP BY query_id
                    ) r2 ON r1.query_id = r2.query_id AND r1.created_at = r2.max_ts
                ) r ON m.query_id = r.query_id
                LEFT JOIN workers w ON w.user_id = CONCAT('labeler_', b.labeler_id)
                LEFT JOIN batch_submissions_seg bs ON bs.batch = b.batch
                GROUP BY b.batch, b.labeler_id, w.username, bs.status, bs.submitted_by, bs.decided_by, batch_status
                ORDER BY b.batch
            """)
            rows = cur.fetchall()
        return {"batches": [dict(r) for r in rows]}
    finally:
        conn.close()


# ── Tags ──────────────────────────────────────────────────────────────────────

class TagRequest(BaseModel):
    batch_id: int
    tag:      str


@router.post("/add_tag")
def add_tag(req: TagRequest, creds: HTTPAuthorizationCredentials = Depends(security)):
    parse_token(creds.credentials)  # auth check only
    if not req.tag.strip():
        raise HTTPException(status_code=400, detail="tag cannot be empty")
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT IGNORE INTO tags_seg (batch, tag) VALUES (%s, %s)",
                (req.batch_id, req.tag.strip()),
            )
        conn.commit()
        return {"ok": True}
    finally:
        conn.close()


@router.post("/remove_tag")
def remove_tag(req: TagRequest, creds: HTTPAuthorizationCredentials = Depends(security)):
    parse_token(creds.credentials)
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM tags_seg WHERE batch = %s AND tag = %s",
                (req.batch_id, req.tag.strip()),
            )
        conn.commit()
        return {"ok": True}
    finally:
        conn.close()


# ── SAM2 mask prediction from bounding box ────────────────────────────────────

import requests as _requests

class PredictMaskRequest(BaseModel):
    image_name: str   # e.g. "verson_2_16_04_2026/00000000024020.jpg"
    width:      int   # natural image width  (pixels)
    height:     int   # natural image height (pixels)
    query_id:   int
    box:        dict  # {x1, y1, x2, y2} in image-pixel coordinates


class PredictMaskFromPointRequest(BaseModel):
    image_name: str         # e.g. "verson_2_16_04_2026/00000000024020.jpg"
    width:      int
    height:     int
    query_id:   int
    points:     list        # [{x, y, label}]  label: 1=foreground, 0=background
    preview:    bool = False  # True = predict only, do NOT save to DB


TORCHSERVE_URL = "http://localhost:7779/predict"


@router.post("/predict_mask_from_point")
def predict_mask_from_point(
    req: PredictMaskFromPointRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Call SAM2 TorchServe with click points and return the predicted RLE mask.
    When preview=True the mask is NOT saved to DB (used for multi-point live preview).
    """
    parse_token(creds.credentials)

    if not req.points:
        raise HTTPException(status_code=400, detail="At least one point is required")

    payload = {
        "image_name": req.image_name,
        "chunk_id":   0,
        "index":      0,
        "query_id":   req.query_id,
        "width":      req.width,
        "height":     req.height,
        "points":     req.points,
        "box":        None,
    }

    try:
        resp = _requests.post(TORCHSERVE_URL, json=payload, timeout=30)
        resp.raise_for_status()
        result = resp.json()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"SAM2 error: {e}")

    rle_obj = {"size": result["size"], "counts": result["counts"]}

    if req.preview:
        return {"rle": rle_obj, "bbox": None, "mask_index": None}

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT COALESCE(MAX(mask_index), -1) + 1 AS next_idx FROM masks_seg WHERE query_id = %s",
                (req.query_id,),
            )
            next_idx = int(cur.fetchone()["next_idx"])
            cur.execute(
                "INSERT INTO masks_seg (query_id, mask_index, rle, bbox) VALUES (%s, %s, %s, %s)",
                (req.query_id, next_idx, json.dumps(rle_obj, ensure_ascii=False), None),
            )
        conn.commit()
    finally:
        conn.close()

    return {"rle": rle_obj, "bbox": None, "mask_index": next_idx}


class SaveMaskRequest(BaseModel):
    query_id: int
    rle:      dict  # {size: [H, W], counts: str}


@router.post("/save_mask")
def save_mask(
    req: SaveMaskRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Persist a pre-computed RLE mask to the DB (used to commit a point-mode preview)."""
    parse_token(creds.credentials)

    rle_obj = {"size": req.rle["size"], "counts": req.rle["counts"]}

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT COALESCE(MAX(mask_index), -1) + 1 AS next_idx FROM masks_seg WHERE query_id = %s",
                (req.query_id,),
            )
            next_idx = int(cur.fetchone()["next_idx"])
            cur.execute(
                "INSERT INTO masks_seg (query_id, mask_index, rle, bbox) VALUES (%s, %s, %s, %s)",
                (req.query_id, next_idx, json.dumps(rle_obj, ensure_ascii=False), None),
            )
        conn.commit()
    finally:
        conn.close()

    return {"rle": rle_obj, "bbox": None, "mask_index": next_idx}


@router.post("/predict_mask")
def predict_mask(
    req: PredictMaskRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Call SAM2 TorchServe with a bounding box and return the predicted RLE mask."""
    parse_token(creds.credentials)  # auth only — any logged-in user may call this

    payload = {
        "image_name": req.image_name,
        "chunk_id":   0,
        "index":      0,
        "query_id":   req.query_id,
        "width":      req.width,
        "height":     req.height,
        "points":     [],
        "box":        req.box,
    }

    try:
        resp = _requests.post(TORCHSERVE_URL, json=payload, timeout=30)
        resp.raise_for_status()
        result = resp.json()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"SAM2 error: {e}")
    print(result)
    rle_obj = {"size": result["size"], "counts": result["counts"]}

    # ── Persist to masks_seg ──────────────────────────────────────────────────
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT COALESCE(MAX(mask_index), -1) + 1 AS next_idx FROM masks_seg WHERE query_id = %s",
                (req.query_id,),
            )
            next_idx = int(cur.fetchone()["next_idx"])
            cur.execute(
                "INSERT INTO masks_seg (query_id, mask_index, rle, bbox) VALUES (%s, %s, %s, %s)",
                (req.query_id, next_idx, json.dumps(rle_obj, ensure_ascii=False), None),
            )
        conn.commit()
    finally:
        conn.close()

    return {
        "rle":        rle_obj,
        "bbox":       None,
        "mask_index": next_idx,
    }


# ── Discussion / conversation per query ───────────────────────────────────────

class DiscussionPostRequest(BaseModel):
    query_id: int
    message:  str


@router.get("/discussion/{query_id}")
def get_discussion(
    query_id: int,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    parse_token(creds.credentials)  # any authenticated user
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT id, user_id, username, role, message, created_at
                FROM discussion_seg
                WHERE query_id = %s
                ORDER BY created_at ASC
            """, (query_id,))
            rows = cur.fetchall()
        return {"messages": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.post("/discussion")
def post_discussion(
    req: DiscussionPostRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload  = parse_token(creds.credentials)
    username = payload.get("sub")
    role     = payload.get("role")
    if not req.message.strip():
        raise HTTPException(status_code=400, detail="Message cannot be empty")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id = user["user_id"]

        with conn.cursor() as cur:
            cur.execute("""
                INSERT INTO discussion_seg (query_id, user_id, username, role, message)
                VALUES (%s, %s, %s, %s, %s)
            """, (req.query_id, user_id, username, role, req.message.strip()))
            new_id = cur.lastrowid
        conn.commit()

        # Return the new message for optimistic UI update
        with conn.cursor() as cur:
            cur.execute("SELECT id, user_id, username, role, message, created_at FROM discussion_seg WHERE id = %s", (new_id,))
            row = cur.fetchone()
        return {"message": dict(row)}
    finally:
        conn.close()


# ── Batch submission workflow (admin submits, boss accepts/rejects) ───────────

class BatchActionRequest(BaseModel):
    batch_id: int
    action:   str   # submit | unsubmit | accept | reject


@router.post("/batch_action")
def batch_action(
    req: BatchActionRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload  = parse_token(creds.credentials)
    username = payload.get("sub")
    role     = payload.get("role")

    action = req.action
    if action in ("submit", "unsubmit") and role not in ("admin", "boss"):
        raise HTTPException(status_code=403, detail="Only admin/boss can submit batches")
    if action in ("accept", "reject") and role != "boss":
        raise HTTPException(status_code=403, detail="Only boss can accept/reject batches")
    if action not in ("submit", "unsubmit", "accept", "reject"):
        raise HTTPException(status_code=400, detail="Invalid action")

    conn = make_conn()
    try:
        if action == "unsubmit":
            with conn.cursor() as cur:
                cur.execute("DELETE FROM batch_submissions_seg WHERE batch = %s", (req.batch_id,))
        elif action == "submit":
            with conn.cursor() as cur:
                cur.execute("""
                    INSERT INTO batch_submissions_seg (batch, status, submitted_by, decided_by)
                    VALUES (%s, 'submitted', %s, NULL)
                    ON DUPLICATE KEY UPDATE
                        status       = 'submitted',
                        submitted_by = VALUES(submitted_by),
                        decided_by   = NULL
                """, (req.batch_id, username))
        elif action in ("accept", "reject"):
            status = "accepted" if action == "accept" else "rejected"
            with conn.cursor() as cur:
                cur.execute("""
                    INSERT INTO batch_submissions_seg (batch, status, decided_by)
                    VALUES (%s, %s, %s)
                    ON DUPLICATE KEY UPDATE status = VALUES(status), decided_by = VALUES(decided_by)
                """, (req.batch_id, status, username))
        conn.commit()
        return {"ok": True, "batch_id": req.batch_id, "action": action}
    finally:
        conn.close()


@router.get("/sup/batch_statuses")
def get_batch_statuses(creds: HTTPAuthorizationCredentials = Depends(security)):
    """Return submission status for all batches (for client-side filtering)."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Supervisor access required")
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT batch, status, submitted_by, decided_by FROM batch_submissions_seg")
            rows = cur.fetchall()
        return {"statuses": {int(r["batch"]): dict(r) for r in rows}}
    finally:
        conn.close()


# ── Batch management: reassign batches between labelers ───────────────────────

@router.get("/sup/labelers")
def get_labelers(creds: HTTPAuthorizationCredentials = Depends(security)):
    """Return all labeler workers for the reassign dropdown."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Supervisor access required")
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT user_id, username,
                       CAST(REPLACE(user_id, 'labeler_', '') AS UNSIGNED) AS labeler_id
                FROM workers
                WHERE role = 'labeler'
                ORDER BY labeler_id
            """)
            rows = cur.fetchall()
        return {"labelers": [dict(r) for r in rows]}
    finally:
        conn.close()


class ReassignRequest(BaseModel):
    batch_id:        int
    from_labeler_id: int
    to_labeler_id:   int


@router.post("/sup/reassign_batch")
def reassign_batch(
    req: ReassignRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Move a batch from one labeler to another."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in ("admin", "boss", "supervisor"):
        raise HTTPException(status_code=403, detail="Supervisor/admin access required")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            # Verify source assignment exists
            cur.execute(
                "SELECT id FROM batch_metadata_seg WHERE batch = %s AND labeler_id = %s",
                (req.batch_id, req.from_labeler_id),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=404,
                    detail=f"Batch {req.batch_id} not assigned to labeler {req.from_labeler_id}")

            # Check target doesn't already have this batch
            cur.execute(
                "SELECT id FROM batch_metadata_seg WHERE batch = %s AND labeler_id = %s",
                (req.batch_id, req.to_labeler_id),
            )
            if cur.fetchone():
                raise HTTPException(status_code=409,
                    detail=f"Labeler {req.to_labeler_id} already has batch {req.batch_id}")

            # Reassign
            cur.execute(
                "UPDATE batch_metadata_seg SET labeler_id = %s WHERE batch = %s AND labeler_id = %s",
                (req.to_labeler_id, req.batch_id, req.from_labeler_id),
            )
        conn.commit()
        return {"ok": True, "batch_id": req.batch_id,
                "from": req.from_labeler_id, "to": req.to_labeler_id}
    finally:
        conn.close()


# ── Status / analytics dashboard ──────────────────────────────────────────────

@router.get("/sup/stats")
def sup_stats(creds: HTTPAuthorizationCredentials = Depends(security)):
    """Aggregated stats for the status dashboard."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Supervisor access required")

    conn = make_conn()
    try:
        with conn.cursor() as cur:

            # ── Labeling totals ──────────────────────────────────────────────
            cur.execute("""
                SELECT
                    SUM(CASE WHEN q.status = 'done' THEN 1 ELSE 0 END) AS done,
                    SUM(CASE WHEN q.status = 'skip' THEN 1 ELSE 0 END) AS skip,
                    SUM(CASE WHEN q.status IS NULL  THEN 1 ELSE 0 END) AS undone,
                    COUNT(*) AS total
                FROM metadata_seg m
                LEFT JOIN (
                    SELECT l1.query_id, l1.status
                    FROM log_seg l1
                    INNER JOIN (
                        SELECT query_id, MAX(id) max_id FROM log_seg GROUP BY query_id
                    ) l2 ON l1.query_id = l2.query_id AND l1.id = l2.max_id
                ) q ON m.query_id = q.query_id
            """)
            lab = cur.fetchone()

            # ── Review totals ────────────────────────────────────────────────
            cur.execute("""
                SELECT
                    SUM(CASE WHEN r.status = 'accept' THEN 1 ELSE 0 END) AS accepted,
                    SUM(CASE WHEN r.status = 'reject' THEN 1 ELSE 0 END) AS rejected,
                    COUNT(m.query_id) AS total,
                    COUNT(r.query_id) AS reviewed
                FROM metadata_seg m
                LEFT JOIN (
                    SELECT r1.query_id, r1.status
                    FROM review_seg r1
                    INNER JOIN (
                        SELECT query_id, MAX(created_at) AS max_ts
                        FROM review_seg GROUP BY query_id
                    ) r2 ON r1.query_id = r2.query_id AND r1.created_at = r2.max_ts
                ) r ON r.query_id = m.query_id
            """)
            rev = cur.fetchone()

            # ── Batch submission totals ──────────────────────────────────────
            cur.execute("""
                SELECT
                    COUNT(DISTINCT b.batch) AS total_batches,
                    SUM(CASE WHEN bs.status = 'submitted' THEN 1 ELSE 0 END) AS submitted,
                    SUM(CASE WHEN bs.status = 'accepted'  THEN 1 ELSE 0 END) AS accepted,
                    SUM(CASE WHEN bs.status = 'rejected'  THEN 1 ELSE 0 END) AS rejected,
                    SUM(CASE WHEN bs.status IS NULL        THEN 1 ELSE 0 END) AS not_submitted
                FROM (SELECT DISTINCT batch FROM batch_metadata_seg) b
                LEFT JOIN batch_submissions_seg bs ON bs.batch = b.batch
            """)
            sub = cur.fetchone()

            # ── Daily labeling (last 30 days) ────────────────────────────────
            cur.execute("""
                SELECT DATE(created_at) AS day,
                       SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
                       SUM(CASE WHEN status = 'skip' THEN 1 ELSE 0 END) AS skip,
                       COUNT(*) AS total
                FROM log_seg
                WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 29 DAY)
                GROUP BY DATE(created_at)
                ORDER BY day
            """)
            daily_label = [{"day": str(r["day"]), "done": r["done"],
                            "skip": r["skip"], "total": r["total"]}
                           for r in cur.fetchall()]

            # ── Daily review (last 30 days) ──────────────────────────────────
            cur.execute("""
                SELECT DATE(created_at) AS day,
                       SUM(CASE WHEN status = 'accept' THEN 1 ELSE 0 END) AS accepted,
                       SUM(CASE WHEN status = 'reject' THEN 1 ELSE 0 END) AS rejected,
                       COUNT(*) AS total
                FROM review_seg
                WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 29 DAY)
                GROUP BY DATE(created_at)
                ORDER BY day
            """)
            daily_review = [{"day": str(r["day"]), "accepted": r["accepted"],
                             "rejected": r["rejected"], "total": r["total"]}
                            for r in cur.fetchall()]

        return {
            "labeling": dict(lab),
            "review":   dict(rev),
            "batches":  dict(sub),
            "daily_labeling": daily_label,
            "daily_review":   daily_review,
        }
    finally:
        conn.close()


# ── Flag / unflag a query (important marker) ──────────────────────────────────

class FlagRequest(BaseModel):
    query_id: int


@router.post("/flag")
def flag_query(req: FlagRequest, creds: HTTPAuthorizationCredentials = Depends(security)):
    payload  = parse_token(creds.credentials)
    username = payload.get("sub")
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id = user["user_id"]
        with conn.cursor() as cur:
            cur.execute(
                "INSERT IGNORE INTO flags_seg (query_id, user_id) VALUES (%s, %s)",
                (req.query_id, user_id),
            )
        conn.commit()
        return {"ok": True, "flagged": True}
    finally:
        conn.close()


@router.delete("/flag")
def unflag_query(req: FlagRequest, creds: HTTPAuthorizationCredentials = Depends(security)):
    payload  = parse_token(creds.credentials)
    username = payload.get("sub")
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id = user["user_id"]
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM flags_seg WHERE query_id = %s AND user_id = %s",
                (req.query_id, user_id),
            )
        conn.commit()
        return {"ok": True, "flagged": False}
    finally:
        conn.close()


# ── Query history timeline (admin/boss) ───────────────────────────────────────

@router.get("/sup/query_log/{query_id}")
def query_log(query_id: int, creds: HTTPAuthorizationCredentials = Depends(security)):
    parse_token(creds.credentials)  # any authenticated user (needed by replay page)

    conn = make_conn()
    try:
        # ── metadata ──────────────────────────────────────────────────────────
        with conn.cursor() as cur:
            cur.execute("""
                SELECT m.query_id, m.image_name, m.expression, m.batch,
                       m.image_width, m.image_height
                FROM metadata_seg m
                WHERE m.query_id = %s
            """, (query_id,))
            meta = cur.fetchone()
        if not meta:
            raise HTTPException(status_code=404, detail="Query not found")

        events = []

        # ── masks (created) ───────────────────────────────────────────────────
        with conn.cursor() as cur:
            cur.execute("""
                SELECT mask_index, created_at
                FROM masks_seg WHERE query_id = %s
                ORDER BY created_at
            """, (query_id,))
            for r in cur.fetchall():
                events.append({
                    "ts": str(r["created_at"]),
                    "type": "mask_add",
                    "icon": "🗂️",
                    "label": f"Mask #{r['mask_index']} added",
                    "actor": None,
                })

        # ── labeling log ──────────────────────────────────────────────────────
        with conn.cursor() as cur:
            cur.execute("""
                SELECT l.status, l.created_at, w.username
                FROM log_seg l
                LEFT JOIN workers w ON w.user_id = l.user_id
                WHERE l.query_id = %s
                ORDER BY l.created_at
            """, (query_id,))
            STATUS_ICON = {"done": "✅", "skip": "⊘", "defer": "⏭️"}
            for r in cur.fetchall():
                events.append({
                    "ts": str(r["created_at"]),
                    "type": "label",
                    "icon": STATUS_ICON.get(r["status"], "✏️"),
                    "label": f"Labeled as {r['status']}",
                    "actor": r["username"],
                })

        # ── reviews ───────────────────────────────────────────────────────────
        with conn.cursor() as cur:
            cur.execute("""
                SELECT rv.status, rv.comment, rv.created_at, w.username
                FROM review_seg rv
                LEFT JOIN workers w ON w.user_id = rv.reviewer_id
                WHERE rv.query_id = %s
                ORDER BY rv.created_at
            """, (query_id,))
            for r in cur.fetchall():
                icon = "✅" if r["status"] == "accept" else "❌"
                label = f"Review: {r['status']}"
                if r["comment"]:
                    label += f' — "{r["comment"]}"'
                events.append({
                    "ts": str(r["created_at"]),
                    "type": "review",
                    "icon": icon,
                    "label": label,
                    "actor": r["username"],
                })

        # ── discussion ────────────────────────────────────────────────────────
        with conn.cursor() as cur:
            cur.execute("""
                SELECT username, role, message, created_at
                FROM discussion_seg
                WHERE query_id = %s
                ORDER BY created_at
            """, (query_id,))
            for r in cur.fetchall():
                events.append({
                    "ts": str(r["created_at"]),
                    "type": "discussion",
                    "icon": "💬",
                    "label": f'"{r["message"]}"',
                    "actor": r["username"],
                    "role": r["role"],
                })

        # ── flags ─────────────────────────────────────────────────────────────
        with conn.cursor() as cur:
            cur.execute("""
                SELECT f.created_at, w.username
                FROM flags_seg f
                LEFT JOIN workers w ON w.user_id = f.user_id
                WHERE f.query_id = %s
                ORDER BY f.created_at
            """, (query_id,))
            for r in cur.fetchall():
                events.append({
                    "ts": str(r["created_at"]),
                    "type": "flag",
                    "icon": "🚩",
                    "label": "Flagged as important",
                    "actor": r["username"],
                })

        events.sort(key=lambda e: e["ts"])
        return {"meta": dict(meta), "events": events}
    finally:
        conn.close()


# ── Masks for a single query (replay / audit) ─────────────────────────────────

@router.get("/masks/{query_id}")
def get_masks_for_query(
    query_id: int,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Return all masks for a query (used by the replay viewer)."""
    parse_token(creds.credentials)
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT mask_index, rle, bbox
                FROM masks_seg WHERE query_id = %s
                ORDER BY mask_index
            """, (query_id,))
            rows = cur.fetchall()
        masks = []
        for r in rows:
            rle_raw = r["rle"]
            rle = json.loads(rle_raw) if isinstance(rle_raw, str) else (rle_raw or {})
            masks.append({"mask_index": int(r["mask_index"]), "rle": rle})
        return {"masks": masks}
    finally:
        conn.close()


# ── Agentic action logging ─────────────────────────────────────────────────────

class LogActionRequest(BaseModel):
    query_id:    int
    action_type: str   # select_mask | delete_mask | delete_all_masks |
                       # predict_by_box | predict_by_point |
                       # zoom | navigate | label | flag
    action_data: dict = {}


@router.post("/log_action")
def log_action(
    req: LogActionRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Record one user interaction for agentic dataset collection."""
    payload  = parse_token(creds.credentials)
    username = payload.get("sub")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username = %s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
        user_id = user["user_id"]

        with conn.cursor() as cur:
            cur.execute(
                """INSERT INTO action_log_seg (query_id, user_id, action_type, action_data)
                   VALUES (%s, %s, %s, %s)""",
                (req.query_id, user_id, req.action_type,
                 json.dumps(req.action_data, ensure_ascii=False)),
            )
        conn.commit()
        return {"ok": True}
    finally:
        conn.close()


@router.get("/action_log/{query_id}")
def get_action_log(
    query_id: int,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """Return the full action log for a query (all authenticated users)."""
    parse_token(creds.credentials)  # auth only — any logged-in user may view replays

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT a.id, a.query_id, a.user_id, w.username,
                       a.action_type, a.action_data, a.created_at
                FROM action_log_seg a
                LEFT JOIN workers w ON w.user_id = a.user_id
                WHERE a.query_id = %s
                ORDER BY a.created_at ASC, a.id ASC
            """, (query_id,))
            rows = cur.fetchall()
        actions = []
        for r in rows:
            row = dict(r)
            # action_data may come back as a string from pymysql — ensure it's a dict
            if isinstance(row.get("action_data"), str):
                try:
                    row["action_data"] = json.loads(row["action_data"])
                except Exception:
                    row["action_data"] = {}
            elif row.get("action_data") is None:
                row["action_data"] = {}
            row["created_at"] = str(row["created_at"])
            actions.append(row)
        return {"actions": actions}
    finally:
        conn.close()
