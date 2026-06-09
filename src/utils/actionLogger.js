import api from "../api";

/**
 * Fire-and-forget action logger for agentic dataset collection.
 *
 * @param {number|null} queryId  - current query_id (skips log if null)
 * @param {string}      type     - action_type string
 * @param {object}      data     - action_data payload
 */
export function logAction(queryId, type, data = {}) {
  if (queryId == null) return;
  api
    .post("/seg_labeling/log_action", {
      query_id:    queryId,
      action_type: type,
      action_data: data,
    })
    .catch((e) => console.warn("[ActionLog] failed:", e?.message));
}
