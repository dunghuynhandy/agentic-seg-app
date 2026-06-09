/**
 * sup_review_cr.comment: either legacy plain text or JSON object
 * { "_general": "...", "1": "feedback for labeler 1", "10": "..." }
 */
export function parseSupervisorComment(raw) {
  if (raw == null || raw === "") return { _general: "" };
  const s = String(raw).trim();
  if (s.startsWith("{")) {
    try {
      const o = JSON.parse(s);
      if (o && typeof o === "object" && !Array.isArray(o)) {
        return { _general: "", ...o };
      }
    } catch (_) {
      /* fall through */
    }
  }
  return { _general: s };
}

/** Human-readable block for labelers / panels (not raw JSON). */
export function formatSupervisorCommentForDisplay(raw) {
  const p = parseSupervisorComment(raw);
  const parts = [];
  if (String(p._general ?? "").trim()) {
    parts.push(`General: ${String(p._general).trim()}`);
  }
  for (const k of Object.keys(p).sort()) {
    if (k === "_general") continue;
    const t = String(p[k] ?? "").trim();
    if (t) parts.push(`Labeler ${k}: ${t}`);
  }
  return parts.length ? parts.join("\n\n") : "";
}

/** Parse labeler id from workers.user_id e.g. "labeler_5" -> 5 */
export function parseLabelerIdFromUserId(userId) {
  if (userId == null || userId === "") return null;
  const s = String(userId).replace(/^labeler_/i, "").trim();
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * What the logged-in labeler should see: general feedback + their slot only
 * (not other labelers' private lines).
 */
export function formatFeedbackForCurrentLabeler(raw, userId) {
  const lid = parseLabelerIdFromUserId(userId);
  const p = parseSupervisorComment(raw);
  const parts = [];

  const gen = String(p._general ?? "").trim();
  if (gen) {
    parts.push(`General:\n${gen}`);
  }

  if (lid != null) {
    const mine = String(p[String(lid)] ?? "").trim();
    if (mine) {
      parts.push(`For you (labeler ${lid}):\n${mine}`);
    }
  } else {
    return formatSupervisorCommentForDisplay(raw);
  }

  return parts.join("\n\n");
}
