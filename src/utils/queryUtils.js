// src/utils/queryLog.js
import api from "../api";

/**
 * Logs labeling actions (done, skip, etc.) for a given query.
 * @param {Object} params - Log parameters.
 * @param {string} params.query_id - Unique query identifier.
 * @param {string} params.status - The status (e.g., "done", "skip").
 * @param {string} params.user_id - The user performing the action.
 */
export async function queryLog({ query_id, status, user_id }) {
  try {
    await api.post("/query_log", {
      query_id,
      status,
      user_id,
    });
  } catch (err) {
    console.error("Failed to log:", err);
  }
}


