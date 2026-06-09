import React, { useState, useCallback } from "react";
import api from "../api";

const GCS_BASE = "https://storage.googleapis.com/falcon-vlm-labeling-data/version_2/";

const TYPE_COLOR = {
  mask_add:   "#60a5fa",
  label:      "#4ade80",
  review:     "#f87171",
  discussion: "#a78bfa",
  flag:       "#fbbf24",
};

const ROLE_COLOR = {
  labeler:    "#60a5fa",
  reviewer:   "#f87171",
  supervisor: "#c084fc",
  admin:      "#c084fc",
  boss:       "#c084fc",
};

const VNT = "Asia/Ho_Chi_Minh";

function formatTs(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleString("vi-VN", {
    timeZone: VNT,
    year: "numeric", month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
  }) + " (VNT)";
}

export default function SegQueryLogPage() {
  const [input,   setInput]   = useState("");
  const [data,    setData]    = useState(null);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState(null);

  const load = useCallback(async () => {
    const id = parseInt(input.trim(), 10);
    if (!id) return;
    setLoading(true); setError(null); setData(null);
    try {
      const res = await api.get(`/seg_labeling/sup/query_log/${id}`);
      setData(res.data);
    } catch (e) {
      setError(e?.response?.data?.detail || e.message);
    } finally {
      setLoading(false);
    }
  }, [input]);

  return (
    <div style={{ padding: "32px 40px", minHeight: "100vh", background: "#080f1e",
      color: "#e2e8f0", boxSizing: "border-box" }}>
      <h4 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#f8fafc",
        marginBottom: 6, letterSpacing: "-.02em" }}>Query Log</h4>
      <p style={{ color: "#64748b", fontSize: "0.85rem", marginBottom: 24 }}>
        Full history of any query — masks, labeling, reviews, discussions, flags
      </p>

      {/* Search */}
      <div style={{ display: "flex", gap: 8, marginBottom: 28, maxWidth: 400 }}>
        <input
          type="number"
          placeholder="Enter Query ID…"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && load()}
          style={{ flex: 1, background: "#0d1526", border: "1px solid #1e293b",
            color: "#f1f5f9", borderRadius: 8, padding: "8px 14px",
            fontSize: "0.95rem", outline: "none" }}
        />
        <button onClick={load} disabled={loading || !input.trim()}
          style={{ background: "#2563eb", border: "none", borderRadius: 8,
            color: "#fff", padding: "8px 20px", fontWeight: 700,
            cursor: loading || !input.trim() ? "default" : "pointer",
            opacity: loading || !input.trim() ? 0.5 : 1 }}>
          {loading ? "…" : "Search"}
        </button>
      </div>

      {error && (
        <div style={{ background: "rgba(239,68,68,.1)", border: "1px solid #dc2626",
          borderRadius: 8, color: "#f87171", padding: "10px 16px", marginBottom: 20 }}>
          {error}
        </div>
      )}

      {data && (
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
          {/* ── Meta card ── */}
          <div style={{ background: "#0d1526", border: "1px solid #1e293b",
            borderRadius: 12, padding: 18, minWidth: 280, maxWidth: 340 }}>
            <div style={{ fontSize: "0.68rem", fontWeight: 700, color: "#64748b",
              textTransform: "uppercase", letterSpacing: ".07em", marginBottom: 10 }}>
              Query #{data.meta.query_id}
            </div>
            <div style={{ fontWeight: 700, color: "#f1f5f9", marginBottom: 6 }}>
              {data.meta.expression}
            </div>
            <div style={{ fontSize: "0.75rem", color: "#475569", marginBottom: 12 }}>
              Batch {data.meta.batch} · {data.meta.image_width}×{data.meta.image_height}
            </div>
            <div style={{ fontSize: "0.72rem", color: "#475569", wordBreak: "break-all",
              marginBottom: 12 }}>{data.meta.image_name}</div>
            {/* Thumbnail */}
            <img
              src={`${GCS_BASE}${data.meta.image_name}`}
              alt=""
              style={{ width: "100%", borderRadius: 8, border: "1px solid #1e293b",
                display: "block", maxHeight: 200, objectFit: "cover" }}
              onError={e => { e.target.style.display = "none"; }}
            />
            <div style={{ marginTop: 12, fontSize: "0.8rem", color: "#64748b" }}>
              {data.events.length} event{data.events.length !== 1 ? "s" : ""}
            </div>
          </div>

          {/* ── Timeline ── */}
          <div style={{ flex: 1, minWidth: 320 }}>
            {data.events.length === 0 && (
              <div style={{ color: "#475569", padding: "24px 0" }}>No events recorded yet.</div>
            )}
            {data.events.map((ev, i) => (
              <div key={i} style={{ display: "flex", gap: 14, marginBottom: 4 }}>
                {/* Spine */}
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center",
                  flexShrink: 0 }}>
                  <div style={{
                    width: 32, height: 32, borderRadius: "50%",
                    background: `${TYPE_COLOR[ev.type] || "#334155"}22`,
                    border: `2px solid ${TYPE_COLOR[ev.type] || "#334155"}`,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: "0.9rem",
                  }}>{ev.icon}</div>
                  {i < data.events.length - 1 && (
                    <div style={{ width: 2, flex: 1, background: "#1e293b", minHeight: 16, margin: "2px 0" }} />
                  )}
                </div>

                {/* Content */}
                <div style={{ paddingBottom: 16, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span style={{ fontWeight: 600, color: "#f1f5f9", fontSize: "0.88rem" }}>
                      {ev.label}
                    </span>
                    {ev.actor && (
                      <span style={{ fontSize: "0.72rem", fontWeight: 700,
                        color: ROLE_COLOR[ev.role] || "#94a3b8",
                        background: `${ROLE_COLOR[ev.role] || "#334155"}22`,
                        borderRadius: 999, padding: "1px 8px" }}>
                        {ev.actor}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "0.7rem", color: "#475569", marginTop: 2 }}>
                    {formatTs(ev.ts)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
