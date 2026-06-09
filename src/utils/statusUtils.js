import { parseLabelerIdFromUserId } from "./supervisorComment";

export function countPorgressStatuses(data) {
  const statusCount = {};

  Object.values(data).forEach((item) => {
    const status = item.status ?? "undone"; // replace null/undefined with "undone"
    statusCount[status] = (statusCount[status] || 0) + 1;
  });

  return statusCount;
}

function normalizeReviewStatus(rv) {
  if (rv == null || rv === "") return "unreviewed";
  const s = String(rv);
  if (s === "accepted_both" || s.startsWith("accepted_labeler")) return "accepted";
  if (s === "rejected_both") return "rejected";
  return s;
}

export function countReviewStatuses(data) {
  const statusCount = {};

  Object.values(data).forEach((item) => {
    const raw = item.review_status ?? "unreviewed";
    const status = normalizeReviewStatus(raw);
    statusCount[status] = (statusCount[status] || 0) + 1;
  });

  return statusCount;
}

/** Review counts for the logged-in labeler (dual-labeler decisions included). */
export function countReviewStatusesForLabeler(data, userId) {
  const statusCount = { accepted: 0, rejected: 0, unreviewed: 0 };
  const items = Array.isArray(data) ? data : Object.values(data);
  for (const item of items) {
    const o = labelerOwnReviewOutcome(item?.review_status, userId);
    statusCount[o] = (statusCount[o] || 0) + 1;
  }
  return statusCount;
}

/**
 * Map sup_review_cr.review_status to per-labeler outcomes for the control panel.
 * @param {string|null|undefined} reviewStatus raw DB value
 * @param {number[]} labelerIds assignees for this batch (numeric ids)
 * @returns {{ lid: number, outcome: "accepted"|"rejected"|"unreviewed" }[]}
 */
export function perLabelerReviewOutcomes(reviewStatus, labelerIds) {
  const rs =
    reviewStatus == null || reviewStatus === ""
      ? "unreviewed"
      : String(reviewStatus).trim();
  const lids = (labelerIds || [])
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n));

  if (lids.length === 0) {
    return [];
  }

  const unrev = () =>
    lids.map((lid) => ({ lid, outcome: "unreviewed" }));

  if (lids.length === 1) {
    const lid = lids[0];
    if (rs === "accepted" || rs === "accepted_both") {
      return [{ lid, outcome: "accepted" }];
    }
    if (rs === "rejected" || rs === "rejected_both") {
      return [{ lid, outcome: "rejected" }];
    }
    if (rs.startsWith("accepted_labeler")) {
      const chosen = parseInt(rs.split(":", 2)[1], 10);
      if (Number.isFinite(chosen) && chosen === lid) {
        return [{ lid, outcome: "accepted" }];
      }
      if (Number.isFinite(chosen)) {
        return [{ lid, outcome: "rejected" }];
      }
    }
    return [{ lid, outcome: "unreviewed" }];
  }

  if (rs === "accepted_both") {
    return lids.map((lid) => ({ lid, outcome: "accepted" }));
  }
  if (rs === "rejected_both") {
    return lids.map((lid) => ({ lid, outcome: "rejected" }));
  }
  if (rs === "accepted" || rs === "rejected") {
    const o = rs === "accepted" ? "accepted" : "rejected";
    return lids.map((lid) => ({ lid, outcome: o }));
  }
  if (rs.startsWith("accepted_labeler")) {
    const chosen = parseInt(rs.split(":", 2)[1], 10);
    if (!Number.isFinite(chosen)) {
      return unrev();
    }
    return lids.map((lid) => ({
      lid,
      outcome: Number(lid) === chosen ? "accepted" : "rejected",
    }));
  }
  if (rs === "unreviewed" || !rs) {
    return unrev();
  }
  return unrev();
}

/**
 * Per-labeler review counts and accept rate over a list of items (e.g. filtered batch rows).
 * Accept % = accepted / (accepted + rejected) among decided items only.
 */
export function perLabelerReviewAcceptStats(filterData, labelerIds) {
  const lids = (labelerIds || [])
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n));
  const acc = Object.fromEntries(
    lids.map((lid) => [
      String(lid),
      { accepted: 0, rejected: 0, unreviewed: 0 },
    ])
  );
  const items = Array.isArray(filterData) ? filterData : Object.values(filterData);
  for (const item of items) {
    const outs = perLabelerReviewOutcomes(item?.review_status, lids);
    for (const { lid, outcome } of outs) {
      const k = String(lid);
      if (acc[k]) acc[k][outcome] += 1;
    }
  }
  const out = {};
  for (const lid of lids) {
    const k = String(lid);
    const c = acc[k];
    const decided = c.accepted + c.rejected;
    out[k] = {
      accepted: c.accepted,
      rejected: c.rejected,
      unreviewed: c.unreviewed,
      decided,
      acceptRatePct: decided > 0 ? Math.round((c.accepted / decided) * 100) : null,
    };
  }
  return out;
}

/**
 * Outcome for the logged-in labeler (labeling UI). Handles accepted_both,
 * rejected_both, accepted_labeler:N, etc.
 * @param {string|null|undefined} reviewStatus
 * @param {string|null|undefined} userId workers.user_id e.g. labeler_5
 * @returns {"accepted"|"rejected"|"unreviewed"}
 */
export function labelerOwnReviewOutcome(reviewStatus, userId) {
  const lid = parseLabelerIdFromUserId(userId);
  const rs =
    reviewStatus == null || reviewStatus === ""
      ? "unreviewed"
      : String(reviewStatus).trim();

  if (lid != null) {
    const rows = perLabelerReviewOutcomes(rs, [lid]);
    if (rows.length === 1) {
      return rows[0].outcome;
    }
  }

  if (!rs || rs === "unreviewed") return "unreviewed";
  if (rs === "rejected" || rs === "rejected_both") return "rejected";
  if (rs === "accepted" || rs === "accepted_both") return "accepted";
  if (rs.startsWith("accepted_labeler")) return "accepted";
  return "unreviewed";
}
