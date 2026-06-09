from fastapi import APIRouter, HTTPException, Depends, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import pandas as pd
import numpy as np
import os
import math
from pydantic import BaseModel
from auth import parse_token
from utils import make_conn
from roles import SUPERVISOR_SCOPE, SUPERVISOR_REVIEW
from typing import List, Optional
import json

router = APIRouter(prefix="/supervisor", tags=["supervisor"])
security = HTTPBearer()

        
class ReviewStatusUpdate(BaseModel):
    query_id: int
    user_id: str
    status: str  # accepted | rejected | accepted_both | rejected_both | accepted_labeler
    preferred_labeler_id: Optional[int] = None  # required when status == accepted_labeler
    
@router.get("/get_overall_metadata")
def get_overall_metadata(creds: HTTPAuthorizationCredentials = Depends(security)):
    payload = parse_token(creds.credentials)
    role = payload.get("role")
    if role not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can access")

    conn = make_conn()
    try:
        # 1) Progress: count by label status (done/undone/skip) in SQL – no big DataFrame
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT COALESCE(q.status, 'undone') AS status, COUNT(*) AS cnt
                FROM metadata_cr m
                LEFT JOIN (
                    SELECT q1.query_id, q1.status
                    FROM query_logs_cr q1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS mid FROM query_logs_cr GROUP BY query_id
                    ) q2 ON q1.query_id = q2.query_id AND q1.id = q2.mid
                ) q ON m.query_id = q.query_id
                GROUP BY COALESCE(q.status, 'undone')
                """
            )
            rows = cursor.fetchall()
        progress = {r["status"]: int(r["cnt"]) for r in rows}
        progress.setdefault("done", 0)
        progress.setdefault("undone", 0)
        progress.setdefault("skip", 0)

        # 2) Review: count by review status in SQL
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT COALESCE(r.status, 'unreviewed') AS status, COUNT(*) AS cnt
                FROM metadata_cr m
                LEFT JOIN (
                    SELECT r1.query_id, r1.status
                    FROM sup_review_cr r1
                    INNER JOIN (
                        SELECT query_id, MAX(id) AS mid FROM sup_review_cr GROUP BY query_id
                    ) r2 ON r1.query_id = r2.query_id AND r1.id = r2.mid
                ) r ON m.query_id = r.query_id
                GROUP BY COALESCE(r.status, 'unreviewed')
                """
            )
            rows = cursor.fetchall()
        review = {r["status"]: int(r["cnt"]) for r in rows}
        review.setdefault("accepted", 0)
        review.setdefault("rejected", 0)
        review.setdefault("unreviewed", 0)

        # 3) Batch status: get one status per batch then count (batch_cr may have no id)
        with conn.cursor() as cursor:
            cursor.execute("SELECT batch, status FROM batch_cr ORDER BY batch")
            batch_rows = cursor.fetchall()
        last_status_per_batch = {int(r["batch"]): r["status"] for r in batch_rows}
        with conn.cursor() as cursor:
            cursor.execute("SELECT batch FROM batch_metadata_cr")
            bm_rows = cursor.fetchall()
        status_counts = {"accepted": 0, "rejected": 0, "submitted": 0, "unsubmitted": 0}
        for r in bm_rows:
            batch_id = int(r["batch"])
            st = last_status_per_batch.get(batch_id, "unsubmitted")
            status_counts[st] = status_counts.get(st, 0) + 1
        batch_status = {k: int(v) for k, v in status_counts.items()}
        batch_status["total"] = len(bm_rows)

        # Batches by number of assigned labelers (0 = in metadata but no batch_metadata row)
        with conn.cursor() as cursor:
            cursor.execute("SELECT DISTINCT batch FROM metadata_cr")
            all_meta_batches = {int(r["batch"]) for r in cursor.fetchall()}
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT batch, COUNT(*) AS n
                FROM batch_metadata_cr
                GROUP BY batch
                """
            )
            assign_rows = cursor.fetchall()
        assign_per_batch = {int(r["batch"]): int(r["n"]) for r in assign_rows}
        assignment_distribution = {"0": 0, "1": 0, "2": 0, "3+": 0}
        for bid in all_meta_batches:
            n = assign_per_batch.get(bid, 0)
            if n == 0:
                assignment_distribution["0"] += 1
            elif n == 1:
                assignment_distribution["1"] += 1
            elif n == 2:
                assignment_distribution["2"] += 1
            else:
                assignment_distribution["3+"] += 1

        # Query counts living in single- vs dual-assignee batches (for workload overview)
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT m.batch, COUNT(*) AS qc
                FROM metadata_cr m
                GROUP BY m.batch
                """
            )
            qrows = cursor.fetchall()
        queries_in_1 = 0
        queries_in_2 = 0
        for r in qrows:
            bid = int(r["batch"])
            qc = int(r["qc"])
            n = assign_per_batch.get(bid, 0)
            if n == 1:
                queries_in_1 += qc
            elif n >= 2:
                queries_in_2 += qc

        return {
            "overall": {
                "progress": progress,
                "review": review,
                "batch_status": batch_status,
                "assignment_distribution": assignment_distribution,
                "queries_in_single_assignee_batches": queries_in_1,
                "queries_in_dual_assignee_batches": queries_in_2,
            }
        }
    finally:
        conn.close()

@router.get("/list_workers")
def list_workers(creds: HTTPAuthorizationCredentials = Depends(security)):
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only supervisor or admin can access")
    conn = make_conn()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT DISTINCT labeler_id FROM batch_metadata_cr ORDER BY labeler_id"
            )
            rows = cursor.fetchall()
        workers = [{"labeler_id": int(r["labeler_id"]), "display": str(r["labeler_id"])} for r in rows]
        return {"workers": workers}
    finally:
        conn.close()


@router.get("/get_worker_metadata")
def get_worker_metadata(
    worker_id: Optional[int] = Query(None, alias="worker_id"),
    batch_id: Optional[int] = Query(None, alias="batch_id"),
    batch_start: Optional[int] = Query(None, alias="batch_start"),
    batch_end: Optional[int] = Query(None, alias="batch_end"),
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    role = payload.get("role")
    if role not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can access labeling items")

    # Resolve which batches to load (precedence: batch_id > worker_id > range)
    if batch_id is not None:
        batch_sql = "SELECT batch, labeler_id FROM batch_metadata_cr WHERE batch = %s"
        batch_params = (batch_id,)
    elif worker_id is not None:
        batch_sql = "SELECT batch, labeler_id FROM batch_metadata_cr WHERE labeler_id = %s"
        batch_params = (worker_id,)
    elif batch_start is not None and batch_end is not None:
        if batch_start > batch_end:
            raise HTTPException(status_code=400, detail="batch_start must be <= batch_end")
        batch_sql = "SELECT batch, labeler_id FROM batch_metadata_cr WHERE batch >= %s AND batch <= %s"
        batch_params = (batch_start, batch_end)
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide one of: worker_id, batch_id, or both batch_start and batch_end",
        )

    conn = make_conn()
    try:
        with conn.cursor() as cursor:
            cursor.execute(batch_sql, batch_params)
            assign_df = pd.DataFrame(
                cursor.fetchall(), columns=["batch", "labeler_id"]
            )

        if len(assign_df) == 0:
            return {"batches": [], "role": role}

        # "By worker" only returns rows for that labeler; expand each batch to all assignees
        # so cards show per-labeler progress like batch_id / range modes.
        if worker_id is not None:
            batch_ids = sorted({int(x) for x in assign_df["batch"].values})
            ph = ",".join(["%s"] * len(batch_ids))
            with conn.cursor() as cursor:
                cursor.execute(
                    f"SELECT batch, labeler_id FROM batch_metadata_cr WHERE batch IN ({ph})",
                    tuple(batch_ids),
                )
                assign_df = pd.DataFrame(
                    cursor.fetchall(), columns=["batch", "labeler_id"]
                )

        # Multiple labelers per batch → group into labeler_ids per batch
        labelers_by_batch = (
            assign_df.groupby("batch")["labeler_id"]
            .apply(lambda s: sorted({int(x) for x in s.tolist()}))
            .to_dict()
        )
        selected_batches = sorted({int(x) for x in assign_df["batch"].values})
        placeholders_batch = ",".join(["%s"] * len(selected_batches))

        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT query_id, batch FROM metadata_cr WHERE batch IN ({placeholders_batch})",
                tuple(selected_batches),
            )
            metadata = pd.DataFrame(cursor.fetchall(), columns=["query_id", "batch"])

        if len(metadata) == 0:
            selected_query_id = []
        else:
            selected_query_id = [int(x) for x in metadata["query_id"].unique()]
        placeholders_q = ",".join(["%s"] * len(selected_query_id)) if selected_query_id else "NULL"

        if selected_query_id:
            with conn.cursor() as cursor:
                cursor.execute(
                    f"SELECT query_id, status FROM sup_review_cr WHERE query_id IN ({placeholders_q})",
                    tuple(selected_query_id),
                )
                sup_review = pd.DataFrame(cursor.fetchall())
            sup_review = sup_review.drop_duplicates(subset=["query_id"], keep="last")

            with conn.cursor() as cursor:
                cursor.execute(
                    f"""
                    SELECT query_id, user_id, status, id
                    FROM query_logs_cr
                    WHERE query_id IN ({placeholders_q})
                    """,
                    tuple(selected_query_id),
                )
                log_rows = cursor.fetchall()
            query_logs_full = pd.DataFrame(
                log_rows,
                columns=["query_id", "user_id", "status", "id"],
            )

            def _norm_labeler_uid(u):
                if u is None:
                    return np.nan
                s = str(u).replace("labeler_", "").strip()
                try:
                    return int(s)
                except ValueError:
                    return np.nan

            if len(query_logs_full) > 0:
                query_logs = (
                    query_logs_full.sort_values("id")
                    .groupby("query_id", as_index=False)
                    .last()[["query_id", "status"]]
                )
                query_logs_full["labeler_id"] = query_logs_full["user_id"].apply(
                    _norm_labeler_uid
                )
                per_l = query_logs_full.dropna(subset=["labeler_id"]).copy()
                per_l = (
                    per_l.sort_values("id")
                    .groupby(["query_id", "labeler_id"], as_index=False)
                    .last()
                )
                per_l = per_l.merge(
                    metadata[["query_id", "batch"]], on="query_id", how="left"
                )
            else:
                query_logs = pd.DataFrame(columns=["query_id", "status"])
                per_l = pd.DataFrame(
                    columns=["query_id", "labeler_id", "status", "batch"]
                )
        else:
            sup_review = pd.DataFrame(columns=["query_id", "status"])
            query_logs = pd.DataFrame(columns=["query_id", "status"])
            per_l = pd.DataFrame(
                columns=["query_id", "labeler_id", "status", "batch"]
            )

        with conn.cursor() as cursor:
            cursor.execute(
                f"SELECT batch, status FROM batch_cr WHERE batch IN ({placeholders_batch})",
                tuple(selected_batches),
            )
            batch = pd.DataFrame(cursor.fetchall())

        with conn.cursor() as cursor:
            cursor.execute("SELECT batch, tag FROM tags_cr")
            tags = pd.DataFrame(cursor.fetchall(), columns=["batch", "tag"])

        sup_review = sup_review.rename(columns={"status": "revew_status"})
        if len(query_logs) == 0:
            metadata["status"] = "undone"
        else:
            metadata = metadata.merge(query_logs, on="query_id", how="left").fillna("undone")
        if len(sup_review) == 0:
            metadata["revew_status"] = "unreviewed"
        else:
            metadata = metadata.merge(sup_review, on="query_id", how="left").fillna("unreviewed")

        batch = batch.drop_duplicates(subset=["batch"], keep="last")
        batch_rows = pd.DataFrame({"batch": selected_batches})
        if len(batch) > 0:
            batch["batch"] = batch["batch"].astype(int)
            batch_rows = batch_rows.merge(
                batch, on="batch", how="left"
            ).fillna("unsubmitted")
        else:
            batch_rows["status"] = "unsubmitted"
        batch_rows = batch_rows.rename(columns={"status": "batch_status"})
        batch_rows.sort_values(by="batch", inplace=True)

        with conn.cursor() as cur:
            cur.execute("SELECT batch, status FROM lock_cr")
            lock = cur.fetchall()
        batch_lock_dict = {item["batch"]: item["status"] for item in lock} if lock else {}

        batches = []
        for _, row in batch_rows.iterrows():
            bid = int(row["batch"])
            lids = labelers_by_batch.get(bid, [])
            b = {
                "batch": bid,
                "worker_id": lids[0] if lids else None,
                "labeler_ids": lids,
                "assignee_count": len(lids),
            }
            b["batch_status"] = row["batch_status"]
            sub_metadata = metadata[metadata["batch"] == bid]
            progress = dict(sub_metadata["status"].value_counts()) if len(sub_metadata) else {}
            for key in progress:
                progress[key] = int(progress[key])
            b.update(progress)

            # Per-labeler labeling progress (same # of examples per labeler = batch size)
            qids = (
                sub_metadata["query_id"].unique().tolist()
                if len(sub_metadata)
                else []
            )
            labeler_progress = {}
            for lid in lids:
                counts = {"done": 0, "skip": 0, "undone": 0}
                for qid in qids:
                    m = per_l[
                        (per_l["batch"] == bid)
                        & (per_l["query_id"] == qid)
                        & (per_l["labeler_id"] == lid)
                    ]
                    if len(m) == 0:
                        counts["undone"] += 1
                    else:
                        st = str(m.iloc[0]["status"])
                        if st == "done":
                            counts["done"] += 1
                        elif st == "skip":
                            counts["skip"] += 1
                        else:
                            counts["undone"] += 1
                labeler_progress[str(int(lid))] = {
                    k: int(v) for k, v in counts.items()
                }
            b["labeler_progress"] = labeler_progress

            # Per-labeler review outcomes (for dual-labeler comparison: accept rate per labeler)
            labeler_review = {
                str(int(lid)): {"accepted": 0, "rejected": 0, "unreviewed": 0}
                for lid in lids
            }

            def _norm_review_status(val):
                if val is None or (isinstance(val, float) and pd.isna(val)):
                    return "unreviewed"
                s = str(val).strip()
                if not s or s.lower() == "nan":
                    return "unreviewed"
                return s

            if len(sub_metadata) and lids:
                for _, rrow in sub_metadata.iterrows():
                    rs = _norm_review_status(rrow.get("revew_status"))
                    if len(lids) >= 2:
                        if rs == "accepted_both":
                            for lid in lids:
                                labeler_review[str(int(lid))]["accepted"] += 1
                        elif rs == "rejected_both":
                            for lid in lids:
                                labeler_review[str(int(lid))]["rejected"] += 1
                        elif rs.startswith("accepted_labeler"):
                            try:
                                chosen = int(rs.split(":", 1)[1])
                            except (IndexError, ValueError):
                                chosen = None
                            for lid in lids:
                                if chosen is not None and int(lid) == chosen:
                                    labeler_review[str(int(lid))]["accepted"] += 1
                                elif chosen is not None:
                                    labeler_review[str(int(lid))]["rejected"] += 1
                                else:
                                    labeler_review[str(int(lid))]["unreviewed"] += 1
                        elif rs in ("accepted",):
                            for lid in lids:
                                labeler_review[str(int(lid))]["accepted"] += 1
                        elif rs in ("rejected",):
                            for lid in lids:
                                labeler_review[str(int(lid))]["rejected"] += 1
                        else:
                            for lid in lids:
                                labeler_review[str(int(lid))]["unreviewed"] += 1
                    else:
                        lid = int(lids[0])
                        key = str(lid)
                        if rs in ("accepted", "accepted_both"):
                            labeler_review[key]["accepted"] += 1
                        elif rs.startswith("accepted_labeler"):
                            try:
                                chosen = int(rs.split(":", 1)[1])
                            except (IndexError, ValueError):
                                chosen = None
                            if chosen is not None and chosen == lid:
                                labeler_review[key]["accepted"] += 1
                            elif chosen is not None:
                                labeler_review[key]["rejected"] += 1
                            else:
                                labeler_review[key]["unreviewed"] += 1
                        elif rs in ("rejected", "rejected_both"):
                            labeler_review[key]["rejected"] += 1
                        else:
                            labeler_review[key]["unreviewed"] += 1
            b["labeler_review"] = labeler_review

            review = dict(sub_metadata["revew_status"].value_counts()) if len(sub_metadata) else {}
            for key in review:
                review[key] = int(review[key])
            # Roll up dual-labeler review statuses for batch cards / filters
            acc = sum(
                review[k]
                for k in review
                if k in ("accepted", "accepted_both")
                or (isinstance(k, str) and k.startswith("accepted_labeler"))
            )
            rej = sum(
                review[k]
                for k in review
                if k in ("rejected", "rejected_both")
            )
            review["accepted"] = acc
            review["rejected"] = rej
            b.update(review)
            b["batch_id"] = b["batch"]

            batch_tags = tags[tags["batch"] == bid]["tag"]
            b["tags"] = list(batch_tags.values) if len(batch_tags) else []

            for key_id in ["batch_status", "tags", "done", "undone", "skip", "unreviewed", "accepted", "rejected"]:
                if key_id not in b:
                    b[key_id] = "unsubmitted" if key_id == "batch_status" else ([] if key_id == "tags" else 0)
            b["lock"] = batch_lock_dict.get(bid, "unlocked")
            batches.append(b)

        return {"batches": batches, "role": role}
    except HTTPException:
        raise
    except Exception as e:
        if conn:
            conn.close()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()


@router.get("/get_metadata/{batch_id}")
def get_supervisor_labeling_items(
    batch_id: str,
    creds: HTTPAuthorizationCredentials = Depends(security)
):
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role = payload.get("role")
    
    # 1. Input Validation and Auth Check
    batch_id = int(batch_id)
    if role not in SUPERVISOR_SCOPE:
        # Use HTTPException for proper status codes
        raise HTTPException(
            status_code=403, 
            detail="Forbidden: Role not authorized to view batch metadata"
        )

    conn = make_conn()
    
    try:
        # 2. Get User ID
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM workers WHERE username=%s", (username,))
            user = cur.fetchone()
            if not user:
                raise HTTPException(status_code=404, detail="User not found")
            user_id = user["user_id"]
        
        
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT image_name, query_id, guide_image FROM metadata_cr WHERE batch = %s",
                (batch_id,),
            )
            metadata = cursor.fetchall()
        metadata = pd.DataFrame(metadata, columns=["image_name", "query_id", "guide_image"])
        metadata["query"] = ""
        metadata["query_vietnamese"] = ""
        
        query_ids = list(metadata["query_id"].unique())
        query_ids = [int(query_id) for query_id in query_ids]

        # Latest labeling status per (query_id, labeler) from query_logs_cr — for dual-labeler UI
        labeling_status_by_labeler = {}
        if query_ids:
            try:
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT query_id, user_id, status, id FROM query_logs_cr "
                        "WHERE query_id IN %s ORDER BY query_id, user_id, id",
                        (query_ids,),
                    )
                    log_rows = cur.fetchall()
                best = {}  # (qid, lid) -> (max_id, status_str)
                for r in log_rows:
                    qid = int(r["query_id"])
                    uid = r.get("user_id")
                    if uid is None:
                        continue
                    s = str(uid).replace("labeler_", "")
                    try:
                        lid = int(s)
                    except ValueError:
                        continue
                    rid = int(r.get("id") or 0)
                    st = str(r.get("status") or "undone").strip().lower()
                    if not st:
                        st = "undone"
                    key = (qid, lid)
                    if key not in best or rid > best[key][0]:
                        best[key] = (rid, st)
                for (qid, lid), (_, st) in best.items():
                    sq = str(qid)
                    if sq not in labeling_status_by_labeler:
                        labeling_status_by_labeler[sq] = {}
                    labeling_status_by_labeler[sq][str(lid)] = st
            except Exception as _ls_err:
                print(f"labeling_status_by_labeler (batch {batch_id}): {_ls_err}")
                labeling_status_by_labeler = {}

        conn = make_conn()
        with conn.cursor() as cursor:
            cursor.execute("SELECT query_id, status FROM query_logs_cr WHERE query_id in %s", (query_ids,))
            query_logs = cursor.fetchall()
        
        query_logs =  pd.DataFrame(query_logs)
        query_logs = query_logs.drop_duplicates(subset=["query_id"], keep="last")
        if len(query_logs) > 0:
            metadata = metadata.merge(query_logs,on="query_id", how="left").fillna("undone")
        else:
            metadata["status"] = np.nan
        metadata["status"]  =  metadata["status"].fillna("undone")
        
        
        with conn.cursor() as cursor:
            cursor.execute("SELECT query_id,viewer,status,comment FROM sup_review_cr WHERE query_id in %s", (query_ids,))
            review = cursor.fetchall()
        review =  pd.DataFrame(review)
        
        review = review.rename(columns={"status": "review_status"})
        
       
        
        if len(review) > 0:
            metadata = metadata.merge(review,on="query_id", how="left")
        else:
            metadata["review_status"] = np.nan
            metadata["viewer"] = np.nan
            metadata["comment"] = np.nan
            
            
        metadata["review_status"] = metadata["review_status"].fillna("unreviewed")
        metadata["viewer"] = metadata["viewer"].fillna("")
        metadata["comment"] = metadata["comment"].fillna("")
        metadata = metadata.to_dict("records")

        # Labelers assigned to this batch (for dual-labeler UI)
        with conn.cursor() as cur:
            cur.execute(
                "SELECT labeler_id FROM batch_metadata_cr WHERE batch = %s ORDER BY labeler_id",
                (batch_id,),
            )
            labelers_for_batch = [int(r["labeler_id"]) for r in cur.fetchall()]

        # Boxes for this batch — split by labeler (user_id) when present
        boxes_by_query = {}
        boxes_by_labeler = {}
        boxes_by_labeler_out = {}
        try:
            with conn.cursor() as cursor:
                try:
                    cursor.execute(
                        """
                        SELECT b.query_id, b.id, b.box, b.action, b.user_id
                        FROM boxes b
                        INNER JOIN metadata_cr m ON b.query_id = m.query_id AND m.batch = %s
                        ORDER BY b.query_id, b.id
                        """,
                        (batch_id,),
                    )
                except Exception:
                    cursor.execute(
                        """
                        SELECT b.query_id, b.id, b.box, b.action, NULL AS user_id
                        FROM boxes b
                        INNER JOIN metadata_cr m ON b.query_id = m.query_id AND m.batch = %s
                        ORDER BY b.query_id, b.id
                        """,
                        (batch_id,),
                    )
                box_rows = cursor.fetchall()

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
                uid = row.get("user_id")
                lid = None
                if uid is not None:
                    s = str(uid).replace("labeler_", "")
                    try:
                        lid = int(s)
                    except ValueError:
                        lid = None
                entry = {"name": name, "box": box_val}
                if lid is not None:
                    entry["labeler_id"] = int(lid)
                boxes_by_query.setdefault(qid, []).append(entry)
                if lid is not None:
                    key = str(lid)
                    boxes_by_labeler.setdefault(key, {})
                    boxes_by_labeler[key].setdefault(qid, []).append(entry)
            # Use string keys so frontend lookup by String(query_id) always matches
            boxes_by_query = {str(k): v for k, v in boxes_by_query.items()}
            for lk, qmap in boxes_by_labeler.items():
                boxes_by_labeler_out[lk] = {str(qk): v for qk, v in qmap.items()}
        except Exception as box_err:
            import traceback
            print(f"Boxes fetch skipped for batch {batch_id}: {box_err}")
            traceback.print_exc()
            boxes_by_labeler_out = {}
        
        with conn.cursor() as cur:
            cur.execute("""
                SELECT batch, status from lock_cr
            """)
            lock = cur.fetchall()

        if len(lock) > 0:
            batch_lock_dict = {item["batch"]: item["status"] for item in lock}
        else:
            batch_lock_dict = {}
            
        return {
            "metadata": metadata,
            "user": user_id,
            "status": None,
            "lock": batch_lock_dict.get(batch_id, "unlocked"),
            "boxes_by_query": boxes_by_query,
            "labelers_for_batch": labelers_for_batch,
            "boxes_by_labeler": boxes_by_labeler_out,
            "labeling_status_by_labeler": labeling_status_by_labeler,
        }

    except Exception as e:
        print(f"Database error: {e}")
        raise HTTPException(status_code=500, detail="Internal Server Error")

    finally:
        # Crucial: ensure connection is closed/returned to pool
        if conn:
            conn.close() # Assuming conn has a close method


@router.post("/edit_status")
def edit_supervisor_status(
    payload: ReviewStatusUpdate,
    creds: HTTPAuthorizationCredentials = Depends(security)
):
    user = parse_token(creds.credentials)
    if user["role"] not in SUPERVISOR_REVIEW:
        raise HTTPException(status_code=403, detail="Permission denied")

    if payload.status == "accepted_labeler":
        if payload.preferred_labeler_id is None:
            raise HTTPException(
                status_code=400,
                detail="preferred_labeler_id is required when status is accepted_labeler",
            )
        db_status = f"accepted_labeler:{int(payload.preferred_labeler_id)}"
    else:
        db_status = payload.status

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            # Try to update existing row
            cur.execute(
                "UPDATE sup_review_cr SET status = %s, viewer = %s WHERE query_id = %s",
                (db_status, payload.user_id, payload.query_id),
            )

            if cur.rowcount == 0:
                # If no row was updated, insert new one
                cur.execute(
                    "INSERT INTO sup_review_cr (query_id, viewer, status) VALUES (%s, %s, %s)",
                    (payload.query_id, payload.user_id, db_status),
                )
            conn.commit()
        return {"success": True, "status": db_status}
    finally:
        conn.close()
    
class CommentUpdate(BaseModel):
    query_id: int
    user_id: str
    comment: str
    
@router.post("/edit_comment")
def update_comment(
    payload: CommentUpdate,
    creds: HTTPAuthorizationCredentials = Depends(security)
):
    user = parse_token(creds.credentials)
    if user["role"] not in SUPERVISOR_REVIEW:
        raise HTTPException(status_code=403, detail="Permission denied")
    
    conn = make_conn()
    try:
        with conn.cursor() as cur:
            # Fix SQL syntax and allow multiline comments
            cur.execute(
                "UPDATE sup_review_cr SET comment = %s, viewer = %s WHERE query_id = %s",
                (payload.comment, payload.user_id, payload.query_id)
            )

            if cur.rowcount == 0:
                # Insert new row if no update occurred
                cur.execute(
                    "INSERT INTO sup_review_cr (query_id, viewer, comment) VALUES (%s, %s, %s)",
                    (payload.query_id, payload.user_id, payload.comment)
                )

            conn.commit()
        return {"success": True}
    finally:
        conn.close()


@router.get("/get_labeler_overview")
def get_supervisor_items(worker: int,
                         creds: HTTPAuthorizationCredentials = Depends(security)):
    
    payload = parse_token(creds.credentials)
    username = payload.get("sub")
    role = payload.get("role")
    labeler_id = worker
    if role not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can access labeling items")
    
    try:
        conn = make_conn()
        labeler_id = worker
        with conn.cursor() as cursor:
            cursor.execute(f"SELECT labeler_id, batch FROM batch_metadata_cr where labeler_id = {labeler_id};")
            batch_metadata = pd.DataFrame(cursor.fetchall())
        selected_batches = batch_metadata["batch"].values
        selected_batches = [int(x) for x in selected_batches]
        selected_batches = tuple(selected_batches)

        with conn.cursor() as cursor:
                    cursor.execute(
                        f"""
                        SELECT query_id, batch
                        FROM metadata_cr
                        WHERE batch IN {selected_batches};
                        """
                    )
                    metadata = pd.DataFrame(cursor.fetchall(), columns=["query_id", "batch"])
                    
        metadata = metadata.merge(batch_metadata, on="batch", how="left")


        selected_query_id  = metadata["query_id"].values
        selected_query_id = [int(x) for x in selected_query_id]
        selected_query_id = tuple(selected_query_id)
        
                
        with conn.cursor() as cursor:
            cursor.execute(f"SELECT query_id, status FROM sup_review_cr WHERE query_id IN {selected_query_id};")
            review = pd.DataFrame(cursor.fetchall())
        review = review.drop_duplicates(subset=["query_id"], keep="last")

        with conn.cursor() as cursor:
            cursor.execute(f"SELECT query_id, status  FROM query_logs_cr WHERE query_id IN {selected_query_id};")
            status = pd.DataFrame(cursor.fetchall())
        status = status.drop_duplicates(subset=["query_id"], keep="last")

        with conn.cursor() as cursor:
            cursor.execute(f"SELECT batch, status FROM batch_cr where batch IN {selected_batches};")
            batch_status = pd.DataFrame(cursor.fetchall())
            batch_status = batch_status.drop_duplicates(subset="batch", keep="last")
            
            

        if len(batch_status) > 0:
            batch_status["batch"] = batch_status["batch"].astype("int")
            batch_metadata = batch_metadata.merge(batch_status, on="batch", how="left")
            batch_metadata["status"] = batch_metadata["status"].fillna("unsubmitted")
        else:
            batch_metadata["status"] = "unsubmitted"

        batch_metadata = batch_metadata.rename(columns={"status": "batch_status"})
        
        
        batch_status_overiew = batch_metadata["batch_status"].value_counts().to_dict()
        
        
        num_batches = len(batch_metadata["batch"])
        for batch_status_unique in ["submitted", "unsubmitted", "accepted", "rejected"]:
            if batch_status_unique not in batch_status_overiew:
                batch_status_overiew[batch_status_unique] = 0
                
        batch_status_overiew["total"] = num_batches
        
        if len(status)  > 0:
            metadata = metadata.merge(status, on="query_id", how="left").fillna('undone')
        else:
            metadata["status"] = 'undone'
            
        
        if len(review) == 0:
            metadata["review_status"] = "unreviewed"
        else:
            review = review.rename(columns={'status': 'review_status'})
            metadata = metadata.merge(review, on="query_id", how="left").fillna('unreviewed')
            
        oveview_all = metadata["status"].value_counts().to_dict()

        progress_labels = ["done", "undone", "skip"]


        all_progress_data = {}
        for name in progress_labels:
            if name not in oveview_all:
                value = 0
            else:
                value = oveview_all[name]
            all_progress_data[name] = value

        review_all = metadata["review_status"].value_counts().to_dict()
        review_labels  = ["accepted", "unreviewed", "rejected"]
        all_review_data = {}
        for name in review_labels:
            if name not in review_all:
                value = 0
            else:
                value = review_all[name]
            all_review_data[name] = value
            
        batch_ids = set(list(batch_metadata["batch"].values))
        batch_ids = [int(item) for item in batch_ids]
        
        batch_status_dict = (
            batch_metadata
            .set_index("batch")["batch_status"]
            .to_dict()
        )
        
        batches = []
        for batch_idx in batch_ids:
            batch_sub_table = metadata[metadata["batch"] == batch_idx]
            batch_progress = batch_sub_table["status"].value_counts().to_dict()
            batch_progress["batch_id"] = batch_idx
            
            review_batch_progress = batch_sub_table["review_status"].value_counts().to_dict()
            batch_progress["batch_status"] = batch_status_dict[batch_idx]

            batch_progress.update(review_batch_progress)
            for name in ["done", "undone", "skip", "unreview", "accepted", "rejected"]:
                if name not in batch_progress:
                    batch_progress[name] = 0
            batches.append(batch_progress)
        
        if 'accepted' in batch_status_overiew:
            del batch_status_overiew['accepted']
        if 'rejected' in batch_status_overiew:
            del batch_status_overiew['rejected']
        
        overal_worker = {}
        overal_worker.update(all_progress_data)
        overal_worker.update(all_review_data)
        overal_worker.update(batch_status_overiew)
        summary = {
            "batches": batches,
            "overal_worker": overal_worker}
        return summary
    except Exception as e:
        print(e)
        
        

@router.get("/batch_management/all")
def batch_management_all(
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """All batches with assignee counts (0 = in metadata_cr but no batch_metadata_cr rows)."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can access")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT batch, GROUP_CONCAT(labeler_id ORDER BY labeler_id) AS lids
                FROM batch_metadata_cr
                GROUP BY batch
                """
            )
            assign_rows = cur.fetchall()
        with conn.cursor() as cur:
            cur.execute("SELECT DISTINCT batch FROM metadata_cr ORDER BY batch")
            all_meta = [int(r["batch"]) for r in cur.fetchall()]

        by_batch = {}
        for r in assign_rows:
            bid = int(r["batch"])
            raw = r.get("lids") or ""
            lids = [int(x) for x in raw.split(",") if str(x).strip().isdigit()]
            by_batch[bid] = lids

        out = []
        for bid in all_meta:
            lids = by_batch.get(bid, [])
            out.append(
                {
                    "batch": bid,
                    "batch_id": bid,
                    "labeler_ids": lids,
                    "assignee_count": len(lids),
                }
            )
        return out
    finally:
        conn.close()


@router.get("/get_batch_management/{labeler_id}")
def get_batch_management(
    labeler_id: int,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    role = payload.get("role")
    if role not in SUPERVISOR_SCOPE:
        raise HTTPException(
            status_code=403, detail="Only Supervisor can access labeling items"
        )

    conn = make_conn()
    try:
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT batch, labeler_id FROM batch_metadata_cr WHERE labeler_id = %s",
                (labeler_id,),
            )
            rows = cursor.fetchall()

        # Empty result: DataFrame([]) has no columns — do not touch batch_metadata["batch"]
        if not rows:
            return []

        batch_metadata = pd.DataFrame(rows)
        batch_metadata["batch"] = batch_metadata["batch"].astype(int)

        with conn.cursor() as cursor:
            cursor.execute("SELECT batch, status FROM batch_cr")
            status_rows = cursor.fetchall()

        if not status_rows:
            batch_metadata["status"] = "unsubmitted"
        else:
            batch_status = pd.DataFrame(status_rows)
            batch_status["batch"] = batch_status["batch"].astype(int)
            batch_status = batch_status.drop_duplicates(subset=["batch"], keep="last")
            batch_metadata = batch_metadata.merge(
                batch_status, on="batch", how="left"
            )
            batch_metadata["status"] = batch_metadata["status"].fillna(
                "unsubmitted"
            )

        return batch_metadata.to_dict("records")
    finally:
        conn.close()


class AssigneeMutationRequest(BaseModel):
    """Add or remove one labeler ↔ batch link (row in batch_metadata_cr)."""

    batch_id: int
    labeler_id: int


class AssigneeBulkRequest(BaseModel):
    """Same labeler added to / removed from many batches at once."""

    batch_ids: List[int]
    labeler_id: int


@router.post("/batch/assignee/add")
def add_batch_assignee(
    data: AssigneeMutationRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """INSERT (labeler_id, batch) if batch exists in metadata_cr and pair is new."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can manage assignees")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM metadata_cr WHERE batch = %s LIMIT 1",
                (data.batch_id,),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Batch not found in metadata_cr")

            cur.execute(
                """
                SELECT 1 FROM batch_metadata_cr
                WHERE batch = %s AND labeler_id = %s
                """,
                (data.batch_id, data.labeler_id),
            )
            if cur.fetchone():
                return {"success": True, "added": False, "message": "Already assigned"}

            cur.execute(
                """
                INSERT INTO batch_metadata_cr (labeler_id, batch)
                VALUES (%s, %s)
                """,
                (data.labeler_id, data.batch_id),
            )
            conn.commit()
            return {"success": True, "added": True, "message": "Assignee added"}
    except HTTPException:
        raise
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()


@router.post("/batch/assignee/add_bulk")
def add_batch_assignee_bulk(
    data: AssigneeBulkRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can manage assignees")

    if not data.batch_ids:
        return {"success": True, "added": 0, "skipped": 0}

    conn = make_conn()
    added = 0
    skipped = 0
    try:
        with conn.cursor() as cur:
            for bid in data.batch_ids:
                cur.execute(
                    "SELECT 1 FROM metadata_cr WHERE batch = %s LIMIT 1",
                    (bid,),
                )
                if not cur.fetchone():
                    skipped += 1
                    continue
                cur.execute(
                    """
                    SELECT 1 FROM batch_metadata_cr
                    WHERE batch = %s AND labeler_id = %s
                    """,
                    (bid, data.labeler_id),
                )
                if cur.fetchone():
                    skipped += 1
                    continue
                cur.execute(
                    """
                    INSERT INTO batch_metadata_cr (labeler_id, batch)
                    VALUES (%s, %s)
                    """,
                    (data.labeler_id, bid),
                )
                added += cur.rowcount
            conn.commit()
        return {"success": True, "added": added, "skipped": skipped}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()


@router.post("/batch/assignee/remove")
def remove_batch_assignee(
    data: AssigneeMutationRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    """DELETE one (labeler_id, batch) row."""
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can manage assignees")

    conn = make_conn()
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                DELETE FROM batch_metadata_cr
                WHERE batch = %s AND labeler_id = %s
                """,
                (data.batch_id, data.labeler_id),
            )
            removed = cur.rowcount
            conn.commit()
            return {
                "success": True,
                "removed": removed,
                "message": "Removed" if removed else "No matching assignment",
            }
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()


@router.post("/batch/assignee/remove_bulk")
def remove_batch_assignee_bulk(
    data: AssigneeBulkRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    if payload.get("role") not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can manage assignees")

    if not data.batch_ids:
        return {"success": True, "removed": 0}

    conn = make_conn()
    total = 0
    try:
        with conn.cursor() as cur:
            for bid in data.batch_ids:
                cur.execute(
                    """
                    DELETE FROM batch_metadata_cr
                    WHERE batch = %s AND labeler_id = %s
                    """,
                    (bid, data.labeler_id),
                )
                total += cur.rowcount
            conn.commit()
        return {"success": True, "removed": total}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()


class MoveBatchRequest(BaseModel):
    batch_ids: List[int]
    to_labeler_id: int

@router.post("/batch/move")
def move_batches(
    data: MoveBatchRequest,
    creds: HTTPAuthorizationCredentials = Depends(security),
):
    payload = parse_token(creds.credentials)
    role = payload.get("role")
    if role not in SUPERVISOR_SCOPE:
        raise HTTPException(status_code=403, detail="Only Supervisor can move batches")

    if not data.batch_ids:
        return {"message": "No batches selected", "count": 0}

    conn = make_conn()
    try:
        with conn.cursor() as cursor:
            query = """
                UPDATE batch_metadata_cr
                SET labeler_id = %s
                WHERE batch IN %s
                AND batch NOT IN (
                    SELECT batch FROM batch_cr WHERE status = 'submitted'
                );
            """
            cursor.execute(
                query,
                (data.to_labeler_id, tuple(data.batch_ids)),
            )

            updated_count = cursor.rowcount
            conn.commit()

            return {
                "message": f"Successfully moved {updated_count} batches",
                "count": updated_count,
            }
    except Exception as e:
        conn.rollback()
        print(f"Error moving batches: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()