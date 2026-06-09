#!/usr/bin/env python3
"""
Standalone export: one chosen labeler + boxes per query (training), using **per-batch**
resolution only (assignees + LOO are scoped to that batch).

Does not modify the FastAPI app or labeling pipeline — run manually or from cron.

Resolution (aligned with supervisor dual-labeler review semantics in app_supervisor_routes):
  - accepted_labeler:X          → labeler X
  - rejected / rejected_both    → skip row (no training pair)
  - accepted / accepted_both    → both are “approved”; pick labeler by highest
    supervisor-accept credit on *other* batch items (leave-one-out), tie-break lower id
  - unreviewed (dual)           → same LOO score on other reviewed items only;
    if no signal, lower labeler_id
  - single assignee             → that labeler if review is not rejected;
    if unreviewed, still export that labeler (rule: single_assignee_unreviewed)

Usage:
  cd /path/to/backend
  # Every distinct batch in metadata_cr (default when batch_id is omitted):
  python export_training_resolved.py --all-batches --out training_all.csv
  python export_training_resolved.py --out training_all.csv
  # One batch:
  python export_training_resolved.py 123 --out training_batch_123.csv

CSV: split, query_id, image_name, batch, chosen_labeler_id, resolution_rule,
  review_status, labeler_status, boxes_json. JSON export includes per_batch stats.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from typing import Any, Dict, List, Optional, Tuple

from utils import make_conn


def _norm_labeler_uid(uid: Any) -> Optional[int]:
    if uid is None:
        return None
    s = str(uid).replace("labeler_", "").strip()
    try:
        return int(s)
    except ValueError:
        return None


def _parse_review(rs: Any) -> str:
    if rs is None:
        return "unreviewed"
    s = str(rs).strip()
    if not s or s.lower() == "nan":
        return "unreviewed"
    return s


def _accept_credits_for_query(review_status: str, labelers: List[int]) -> Dict[int, float]:
    """Per-query score used for LOO winner: higher = more supervisor support for that labeler."""
    rs = _parse_review(review_status)
    lids = [int(x) for x in labelers]
    out = {lid: 0.0 for lid in lids}
    if len(lids) >= 2:
        if rs == "accepted_both":
            for lid in lids:
                out[lid] = 1.0
        elif rs == "rejected_both":
            pass
        elif rs.startswith("accepted_labeler"):
            try:
                chosen = int(rs.split(":", 1)[1])
            except (IndexError, ValueError):
                chosen = None
            if chosen is not None and chosen in out:
                out[chosen] = 1.0
        elif rs == "accepted":
            for lid in lids:
                out[lid] = 1.0
        elif rs == "rejected":
            pass
        else:
            pass  # unreviewed / unknown → no credit
    else:
        if len(lids) == 1:
            lid = lids[0]
            if rs in ("accepted", "accepted_both"):
                out[lid] = 1.0
            elif rs.startswith("accepted_labeler"):
                try:
                    chosen = int(rs.split(":", 1)[1])
                except (IndexError, ValueError):
                    chosen = None
                if chosen == lid:
                    out[lid] = 1.0
            elif rs in ("rejected", "rejected_both"):
                pass
            # unreviewed: no credit from this row for LOO; single-labeler handled elsewhere
    return out


def _resolve_chosen_labeler(
    query_id: int,
    batch_labelers: List[int],
    review_status: str,
    all_batch_reviews: List[Tuple[int, str]],
) -> Tuple[Optional[int], str, bool]:
    """
    Returns (chosen_labeler_id | None, resolution_rule, skip_for_training).

    skip_for_training: True when review rejects the example (no ground truth from this pipeline).
    """
    rs = _parse_review(review_status)
    lids = sorted({int(x) for x in batch_labelers})
    if len(lids) == 0:
        return None, "no_assignees", True

    def loo_pick() -> int:
        totals = {lid: 0.0 for lid in lids}
        for qid2, rs2 in all_batch_reviews:
            if int(qid2) == int(query_id):
                continue
            cred = _accept_credits_for_query(rs2, lids)
            for lid in lids:
                totals[lid] += cred.get(lid, 0.0)
        best = max(totals.values()) if totals else 0.0
        candidates = sorted([lid for lid, t in totals.items() if t == best and best > 0])
        if candidates:
            return candidates[0]
        return lids[0]

    if len(lids) == 1:
        lid = lids[0]
        if rs in ("rejected", "rejected_both"):
            return None, "single_rejected", True
        if rs.startswith("accepted_labeler"):
            try:
                chosen = int(rs.split(":", 1)[1])
            except (IndexError, ValueError):
                chosen = None
            if chosen == lid:
                return lid, "accepted_labeler", False
            return None, "single_accepted_labeler_mismatch", True
        if rs in ("accepted", "accepted_both"):
            return lid, "single_accepted", False
        return lid, "single_assignee_unreviewed", False

    # Dual (or more): multi-assignee — use first two for tie logic if >2? Use all in lids.
    if rs.startswith("accepted_labeler"):
        try:
            chosen = int(rs.split(":", 1)[1])
        except (IndexError, ValueError):
            chosen = None
        if chosen is not None and chosen in lids:
            return chosen, "accepted_labeler", False
        return None, "accepted_labeler_invalid", True

    if rs in ("rejected", "rejected_both"):
        return None, "rejected_both", True

    if rs in ("accepted", "accepted_both"):
        return loo_pick(), "approved_both_loo", False

    if rs == "unreviewed":
        return loo_pick(), "unreviewed_loo", False

    return loo_pick(), "fallback_loo", False


def _load_batch(conn, batch_id: int) -> Dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute(
            "SELECT query_id, image_name, batch FROM metadata_cr WHERE batch = %s ORDER BY query_id",
            (batch_id,),
        )
        meta_rows = cur.fetchall()
    if not meta_rows:
        return {"metadata": [], "labelers": [], "reviews": {}, "logs": {}, "boxes": []}

    qids = [int(r["query_id"]) for r in meta_rows]
    ph = ",".join(["%s"] * len(qids))

    with conn.cursor() as cur:
        cur.execute(
            f"SELECT labeler_id FROM batch_metadata_cr WHERE batch = %s ORDER BY labeler_id",
            (batch_id,),
        )
        labelers = [int(r["labeler_id"]) for r in cur.fetchall()]

    reviews: Dict[int, str] = {}
    with conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT r1.query_id, r1.status
            FROM sup_review_cr r1
            INNER JOIN (
                SELECT query_id, MAX(id) AS mid
                FROM sup_review_cr
                WHERE query_id IN ({ph})
                GROUP BY query_id
            ) r2 ON r1.query_id = r2.query_id AND r1.id = r2.mid
            """,
            tuple(qids),
        )
        for r in cur.fetchall():
            reviews[int(r["query_id"])] = str(r["status"])

    logs: Dict[Tuple[int, int], str] = {}
    with conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT query_id, user_id, status, id
            FROM query_logs_cr
            WHERE query_id IN ({ph})
            ORDER BY query_id, id
            """,
            tuple(qids),
        )
        for r in cur.fetchall():
            lid = _norm_labeler_uid(r.get("user_id"))
            if lid is None:
                continue
            qid = int(r["query_id"])
            logs[(qid, lid)] = str(r.get("status") or "undone").strip().lower() or "undone"

    box_rows: List[dict] = []
    with conn.cursor() as cur:
        try:
            cur.execute(
                f"""
                SELECT b.query_id, b.id, b.box, b.action, b.user_id
                FROM boxes b
                INNER JOIN metadata_cr m ON b.query_id = m.query_id AND m.batch = %s
                ORDER BY b.query_id, b.id
                """,
                (batch_id,),
            )
        except Exception:
            cur.execute(
                f"""
                SELECT b.query_id, b.id, b.box, b.action, NULL AS user_id
                FROM boxes b
                INNER JOIN metadata_cr m ON b.query_id = m.query_id AND m.batch = %s
                ORDER BY b.query_id, b.id
                """,
                (batch_id,),
            )
        box_rows = cur.fetchall()

    return {
        "metadata": meta_rows,
        "labelers": labelers,
        "reviews": reviews,
        "logs": logs,
        "boxes": box_rows,
    }


def _list_batch_ids(conn) -> List[int]:
    with conn.cursor() as cur:
        cur.execute("SELECT DISTINCT batch FROM metadata_cr ORDER BY batch ASC")
        return [int(r["batch"]) for r in cur.fetchall()]


def _boxes_for_labeler(
    box_rows: List[dict], query_id: int, labeler_id: int
) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    seen = set()
    for row in box_rows:
        if int(row["query_id"]) != int(query_id):
            continue
        rid = row["id"]
        if rid in seen:
            continue
        seen.add(rid)
        lid = _norm_labeler_uid(row.get("user_id"))
        if lid is not None and lid != int(labeler_id):
            continue
        if lid is None:
            # Legacy rows with no user_id: only attach if no per-labeler boxes exist for this query
            continue
        name = row.get("action") or str(rid)
        box_val = row["box"]
        if isinstance(box_val, str):
            try:
                box_val = json.loads(box_val)
            except Exception:
                box_val = {}
        out.append({"name": name, "box": box_val})
    return out


def _boxes_legacy_all(box_rows: List[dict], query_id: int) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    seen = set()
    for row in box_rows:
        if int(row["query_id"]) != int(query_id):
            continue
        rid = row["id"]
        if rid in seen:
            continue
        seen.add(rid)
        if _norm_labeler_uid(row.get("user_id")) is not None:
            continue
        name = row.get("action") or str(rid)
        box_val = row["box"]
        if isinstance(box_val, str):
            try:
                box_val = json.loads(box_val)
            except Exception:
                box_val = {}
        out.append({"name": name, "box": box_val})
    return out


def _process_loaded_batch(batch_id: int, data: Dict[str, Any]) -> Dict[str, Any]:
    """Apply resolution rules to rows already loaded for one batch."""
    meta = data["metadata"]
    labelers = data["labelers"]
    reviews = data["reviews"]
    logs: Dict[Tuple[int, int], str] = data["logs"]
    box_rows: List[dict] = data["boxes"]

    all_batch_reviews: List[Tuple[int, str]] = [
        (int(r["query_id"]), reviews.get(int(r["query_id"]), "unreviewed")) for r in meta
    ]

    items: List[Dict[str, Any]] = []
    skipped: List[Dict[str, Any]] = []

    for row in meta:
        qid = int(row["query_id"])
        rs = reviews.get(qid, "unreviewed")
        chosen, rule, skip = _resolve_chosen_labeler(qid, labelers, rs, all_batch_reviews)

        if skip or chosen is None:
            skipped.append(
                {
                    "query_id": qid,
                    "image_name": row.get("image_name"),
                    "batch": int(batch_id),
                    "review_status": _parse_review(rs),
                    "resolution_rule": rule,
                }
            )
            continue

        boxes = _boxes_for_labeler(box_rows, qid, chosen)
        if not boxes:
            boxes = _boxes_legacy_all(box_rows, qid)

        labeler_status = logs.get((qid, chosen), "undone")

        items.append(
            {
                "query_id": qid,
                "image_name": row.get("image_name"),
                "batch": int(batch_id),
                "chosen_labeler_id": int(chosen),
                "resolution_rule": rule,
                "review_status": _parse_review(rs),
                "labeler_status": labeler_status,
                "boxes": boxes,
            }
        )

    lids = sorted({int(x) for x in labelers})
    return {
        "batch_id": int(batch_id),
        "labelers_for_batch": lids,
        "included": items,
        "skipped": skipped,
        "stats": {
            "included_count": len(items),
            "skipped_count": len(skipped),
        },
    }


def build_training_export(batch_id: int, db: Optional[str] = None) -> Dict[str, Any]:
    conn = make_conn(db=db) if db else make_conn()
    try:
        data = _load_batch(conn, batch_id)
    finally:
        conn.close()
    return _process_loaded_batch(batch_id, data)


def build_training_export_all(db: Optional[str] = None) -> Dict[str, Any]:
    """All batches from metadata_cr: same rules as single-batch, one row set per batch."""
    conn = make_conn(db=db) if db else make_conn()
    try:
        batch_ids = _list_batch_ids(conn)
        all_included: List[Dict[str, Any]] = []
        all_skipped: List[Dict[str, Any]] = []
        per_batch: Dict[str, Any] = {}
        labelers_by_batch: Dict[str, List[int]] = {}
        for bid in batch_ids:
            data = _load_batch(conn, bid)
            part = _process_loaded_batch(bid, data)
            all_included.extend(part["included"])
            all_skipped.extend(part["skipped"])
            per_batch[str(bid)] = {
                "included_count": part["stats"]["included_count"],
                "skipped_count": part["stats"]["skipped_count"],
                "labeler_ids": part["labelers_for_batch"],
            }
            labelers_by_batch[str(bid)] = part["labelers_for_batch"]
    finally:
        conn.close()

    return {
        "scope": "all_batches",
        "batch_ids": batch_ids,
        "labelers_by_batch": labelers_by_batch,
        "included": all_included,
        "skipped": all_skipped,
        "per_batch": per_batch,
        "stats": {
            "batch_count": len(batch_ids),
            "included_count": len(all_included),
            "skipped_count": len(all_skipped),
        },
    }


def write_export_csv(fp, payload: Dict[str, Any]) -> None:
    """Write one CSV table: included rows + skipped rows (boxes_json empty for skipped)."""
    fieldnames = [
        "split",
        "query_id",
        "image_name",
        "batch",
        "chosen_labeler_id",
        "resolution_rule",
        "review_status",
        "labeler_status",
        "boxes_json",
    ]
    w = csv.DictWriter(fp, fieldnames=fieldnames, extrasaction="ignore")
    w.writeheader()

    def _csv_sort_key(r: Dict[str, Any]) -> Tuple[int, int]:
        b = r.get("batch")
        q = r.get("query_id")
        try:
            bi = int(b) if b is not None and b != "" else 0
        except (TypeError, ValueError):
            bi = 0
        try:
            qi = int(q) if q is not None else 0
        except (TypeError, ValueError):
            qi = 0
        return (bi, qi)

    for row in sorted(payload["included"], key=_csv_sort_key):
        w.writerow(
            {
                "split": "included",
                "query_id": row["query_id"],
                "image_name": row.get("image_name") or "",
                "batch": row["batch"],
                "chosen_labeler_id": row["chosen_labeler_id"],
                "resolution_rule": row["resolution_rule"],
                "review_status": row["review_status"],
                "labeler_status": row["labeler_status"],
                "boxes_json": json.dumps(row["boxes"], ensure_ascii=False),
            }
        )
    for row in sorted(payload["skipped"], key=_csv_sort_key):
        w.writerow(
            {
                "split": "skipped",
                "query_id": row["query_id"],
                "image_name": row.get("image_name") or "",
                "batch": row.get("batch", payload.get("batch_id", "")),
                "chosen_labeler_id": "",
                "resolution_rule": row["resolution_rule"],
                "review_status": row["review_status"],
                "labeler_status": "",
                "boxes_json": "",
            }
        )


def main() -> None:
    p = argparse.ArgumentParser(
        description="Export resolved training annotations (per-batch rules). "
        "Use --all-batches or omit batch_id for every batch in metadata_cr."
    )
    p.add_argument(
        "batch_id",
        nargs="?",
        type=int,
        default=None,
        help="Numeric batch to export; omit with --all-batches (default: all batches)",
    )
    p.add_argument(
        "--all-batches",
        action="store_true",
        help="Export every distinct batch from metadata_cr (default if batch_id omitted)",
    )
    p.add_argument(
        "--out",
        type=str,
        default="",
        help="Output path: .csv → CSV, .json → JSON; stdout if empty (JSON unless --csv)",
    )
    p.add_argument(
        "--csv",
        action="store_true",
        help="Force CSV (use with --out or print CSV to stdout)",
    )
    p.add_argument("--db", type=str, default="", help="Override utils.DB_NAME for this run")
    args = p.parse_args()

    if args.all_batches and args.batch_id is not None:
        p.error("Use either a numeric batch_id or --all-batches, not both")

    use_all = args.all_batches or args.batch_id is None

    try:
        if use_all:
            payload = build_training_export_all(db=args.db if args.db else None)
        else:
            payload = build_training_export(
                args.batch_id,
                db=args.db if args.db else None,
            )
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)

    use_csv = args.csv or (args.out and args.out.lower().endswith(".csv"))

    inc = payload["stats"]["included_count"]
    sk = payload["stats"]["skipped_count"]
    extra = ""
    if payload.get("scope") == "all_batches":
        extra = f", {payload['stats']['batch_count']} batches"

    if use_csv:
        if args.out:
            with open(args.out, "w", newline="", encoding="utf-8") as f:
                write_export_csv(f, payload)
            print(f"Wrote {args.out} ({inc} included, {sk} skipped{extra})", file=sys.stderr)
        else:
            write_export_csv(sys.stdout, payload)
        return

    text = json.dumps(payload, indent=2, ensure_ascii=False)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text)
        print(f"Wrote {args.out} ({inc} included, {sk} skipped{extra})")
    else:
        print(text)


if __name__ == "__main__":
    main()
