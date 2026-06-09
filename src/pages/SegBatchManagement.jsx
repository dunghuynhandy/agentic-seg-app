import React, { useEffect, useState, useCallback } from "react";
import api from "../api";

export default function SegBatchManagement() {
  const [batches,  setBatches]  = useState([]);  // from batch_overview
  const [labelers, setLabelers] = useState([]);  // all labelers for dropdown
  const [loading,  setLoading]  = useState(true);
  const [search,   setSearch]   = useState("");
  const [workerFilter, setWorkerFilter] = useState("");
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo,   setRangeTo]   = useState("");
  const [msg, setMsg] = useState(null); // {text, ok}

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get("/seg_labeling/sup/batch_overview"),
      api.get("/seg_labeling/sup/labelers"),
    ]).then(([bRes, lRes]) => {
      setBatches(bRes.data.batches || []);
      setLabelers(lRes.data.labelers || []);
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  // Group by batch (one row per batch/labeler pair)
  const rows = batches.map(b => ({
    batch_id:   b.batch,
    labeler_id: b.labeler_id,
    username:   b.username || `labeler_${b.labeler_id}`,
    total:  b.total,
    done:   b.done,
    skip:   b.skip,
    undone: b.undone,
  }));

  const filtered = rows.filter(r => {
    const s = search.trim();
    const w = workerFilter.trim();
    const from = rangeFrom !== "" ? parseInt(rangeFrom, 10) : null;
    const to   = rangeTo   !== "" ? parseInt(rangeTo,   10) : null;
    const matchSearch = !s || String(r.batch_id) === s || r.username === s || String(r.labeler_id) === s;
    const matchWorker = !w || r.username === w || String(r.labeler_id) === w;
    const matchRange  = (from === null || r.batch_id >= from) && (to === null || r.batch_id <= to);
    return matchSearch && matchWorker && matchRange;
  });

  const reassign = useCallback(async (batchId, fromId, toId) => {
    if (!toId) return;
    setMsg(null);
    try {
      await api.post("/seg_labeling/sup/reassign_batch", {
        batch_id:        batchId,
        from_labeler_id: fromId,
        to_labeler_id:   toId,
      });
      setMsg({ text: `Batch #${batchId} moved from labeler ${fromId} → ${toId}.`, ok: true });
      load();
    } catch (err) {
      setMsg({ text: err?.response?.data?.detail || "Reassign failed.", ok: false });
    }
  }, [load]);

  return (
    <div style={{ padding: "32px 40px", minHeight: "100vh", background: "#080f1e", color: "#e2e8f0" }}>
      <h4 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#f8fafc",
        marginBottom: 6, letterSpacing: "-.02em" }}>Batch Management</h4>
      <p style={{ color: "#64748b", fontSize: "0.85rem", marginBottom: 20 }}>
        Reassign batches between labelers
      </p>

      {msg && (
        <div style={{ padding: "9px 14px", borderRadius: 8, marginBottom: 16, fontSize: "0.84rem",
          background: msg.ok ? "rgba(74,222,128,.1)" : "rgba(239,68,68,.1)",
          border: `1px solid ${msg.ok ? "#16a34a" : "#dc2626"}`,
          color: msg.ok ? "#4ade80" : "#f87171" }}>
          {msg.text}
        </div>
      )}

      {/* Filters */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap", alignItems: "center" }}>
        <input placeholder="Batch ID or worker" value={search}
          onChange={e => setSearch(e.target.value)}
          style={inputStyle} />
        <input placeholder="Worker ID / username" value={workerFilter}
          onChange={e => setWorkerFilter(e.target.value)}
          style={inputStyle} />
        <input type="number" placeholder="Batch from" value={rangeFrom}
          onChange={e => setRangeFrom(e.target.value)} style={{ ...inputStyle, width: 110 }} />
        <span style={{ color: "#475569" }}>–</span>
        <input type="number" placeholder="Batch to" value={rangeTo}
          onChange={e => setRangeTo(e.target.value)} style={{ ...inputStyle, width: 110 }} />
        {(search || workerFilter || rangeFrom || rangeTo) && (
          <button onClick={() => { setSearch(""); setWorkerFilter(""); setRangeFrom(""); setRangeTo(""); }}
            style={{ background: "none", border: "none", color: "#64748b", cursor: "pointer", fontSize: "0.8rem" }}>
            ✕ Clear
          </button>
        )}
        <span style={{ marginLeft: "auto", fontSize: "0.75rem", color: "#475569" }}>
          {filtered.length} rows
        </span>
      </div>

      {loading ? (
        <div style={{ color: "#64748b", padding: "40px 0", textAlign: "center" }}>Loading…</div>
      ) : (
        <div style={{ borderRadius: 10, overflow: "hidden", border: "1px solid #1e293b" }}>
          {/* Table header */}
          <div style={{ display: "grid", gridTemplateColumns: "80px 100px 160px 80px 80px 80px 80px 1fr",
            background: "#0d1526", padding: "8px 14px", gap: 8 }}>
            {["Batch", "Labeler ID", "Username", "Total", "Done", "Skip", "Left", "Reassign to"].map(h => (
              <span key={h} style={{ fontSize: "0.68rem", fontWeight: 700, color: "#64748b",
                textTransform: "uppercase", letterSpacing: ".06em" }}>{h}</span>
            ))}
          </div>

          {filtered.length === 0 && (
            <div style={{ padding: "30px 14px", textAlign: "center", color: "#475569" }}>No batches match.</div>
          )}

          {filtered.map((r, i) => (
            <BatchRow key={`${r.batch_id}-${r.labeler_id}`}
              row={r} onReassign={reassign}
              stripe={i % 2 === 0} />
          ))}
        </div>
      )}
    </div>
  );
}

function BatchRow({ row, onReassign, stripe }) {
  const [toId, setToId] = useState("");
  const valid = toId.trim() !== "" && parseInt(toId, 10) !== row.labeler_id;

  return (
    <div style={{
      display: "grid", gridTemplateColumns: "80px 100px 160px 80px 80px 80px 80px 1fr",
      alignItems: "center", gap: 8, padding: "9px 14px",
      background: stripe ? "#0a1020" : "#0d1526",
      borderTop: "1px solid #1e293b11",
    }}>
      <span style={{ fontWeight: 700, color: "#f1f5f9" }}>#{row.batch_id}</span>
      <span style={{ color: "#60a5fa", fontFamily: "monospace" }}>{row.labeler_id}</span>
      <span style={{ color: "#cbd5e1" }}>{row.username}</span>
      <span style={{ color: "#94a3b8", fontVariantNumeric: "tabular-nums" }}>{row.total}</span>
      <span style={{ color: "#4ade80", fontWeight: 600 }}>{row.done}</span>
      <span style={{ color: "#fbbf24", fontWeight: 600 }}>{row.skip}</span>
      <span style={{ color: row.undone > 0 ? "#f87171" : "#94a3b8", fontWeight: row.undone > 0 ? 600 : 400 }}>{row.undone}</span>

      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          type="number"
          placeholder="Worker ID"
          value={toId}
          onChange={e => setToId(e.target.value)}
          onKeyDown={e => e.key === "Enter" && valid && onReassign(row.batch_id, row.labeler_id, parseInt(toId, 10)) && setToId("")}
          style={{ background: "#0a1020", border: "1px solid #1e293b", color: "#f1f5f9",
            borderRadius: 6, padding: "4px 8px", fontSize: "0.8rem", width: 90, outline: "none" }}
        />
        <button
          disabled={!valid}
          onClick={() => { onReassign(row.batch_id, row.labeler_id, parseInt(toId, 10)); setToId(""); }}
          style={{
            background: valid ? "#2563eb" : "#1e293b",
            border: "none", borderRadius: 6, color: valid ? "#fff" : "#475569",
            padding: "5px 12px", fontSize: "0.78rem", fontWeight: 700,
            cursor: valid ? "pointer" : "default", transition: "background .12s", whiteSpace: "nowrap",
          }}>
          Move →
        </button>
      </div>
    </div>
  );
}

const inputStyle = {
  background: "#0d1526", border: "1px solid #1e293b", color: "#f1f5f9",
  borderRadius: 6, padding: "5px 10px", fontSize: "0.82rem", width: 170, outline: "none",
};
