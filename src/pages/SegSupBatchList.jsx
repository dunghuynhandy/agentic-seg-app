import React, { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { WithContext as ReactTags } from "react-tag-input";
import { auth } from "../auth";
import api from "../api";
import "./SegBatchLabeling.css";
import "./tags.css";

const PAGE_SIZE = 30;


// ── Reusable segmented progress block ────────────────────────────────────────
function ProgressBlock({ label, total, segments }) {
  if (!total) return null;
  return (
    <div style={{ marginBottom: 8 }}>
      {/* Label row */}
      <div style={{ display: "flex", justifyContent: "space-between",
        alignItems: "center", marginBottom: 3 }}>
        <span style={{ fontSize: "0.6rem", fontWeight: 700, color: "#64748b",
          textTransform: "uppercase", letterSpacing: ".07em" }}>{label}</span>
        <div style={{ display: "flex", gap: 8 }}>
          {segments.map(s => (
            <span key={s.name} style={{ fontSize: "0.68rem", fontWeight: 700, color: s.color,
              display: "flex", alignItems: "center", gap: 3 }}>
              <span style={{ width: 7, height: 7, borderRadius: 2,
                background: s.color, display: "inline-block", flexShrink: 0 }} />
              {s.value}
              <span style={{ color: "#475569", fontWeight: 400 }}>
                {Math.round(s.value / total * 100)}%
              </span>
            </span>
          ))}
        </div>
      </div>
      {/* Segmented bar */}
      <div style={{ height: 8, background: "#1e293b", borderRadius: 999,
        overflow: "hidden", display: "flex" }}>
        {segments.map((s, i) => {
          const pct = (s.value / total) * 100;
          if (!pct) return null;
          return (
            <div key={i} style={{
              height: "100%", width: `${pct}%`,
              background: s.color,
              borderRadius: i === 0 ? "999px 0 0 999px" : i === segments.length - 1 ? "0 999px 999px 0" : 0,
              transition: "width .4s ease",
            }} title={`${s.name}: ${s.value} (${Math.round(pct)}%)`} />
          );
        })}
      </div>
    </div>
  );
}

export default function SegSupBatchList() {
  const [batches, setBatches]       = useState([]);
  const [labelFilter, setLabelFilter]   = useState("all");  // all|done|progress|left
  const [reviewFilter, setReviewFilter] = useState("all");
  const [currentPage, setCurrentPage]   = useState(1);
  const [search, setSearch]             = useState("");
  const [workerSearch, setWorkerSearch] = useState("");
  const [rangeFrom, setRangeFrom]       = useState("");
  const [rangeTo, setRangeTo]           = useState("");
  const navigate = useNavigate();

  const role    = auth.getRole();
  const isBoss  = role === "boss";
  const isAdmin = role === "admin" || role === "boss"; // boss can also submit

  // Boss defaults to submitted-only view
  const [submissionFilter, setSubmissionFilter] = useState(isBoss ? "submitted" : "all");

  useEffect(() => {
    api.get("/seg_labeling/sup/batch_overview").then(r => setBatches(r.data.batches || []));
  }, []);

  useEffect(() => { setCurrentPage(1); }, [labelFilter, reviewFilter, submissionFilter, search, workerSearch, rangeFrom, rangeTo]);

  // Aggregate totals per batch_id
  const batchMap = {};
  for (const b of batches) {
    if (!batchMap[b.batch]) {
      batchMap[b.batch] = { batch_id: b.batch, done: 0, skip: 0, undone: 0, defer: 0,
        accepted: 0, rejected: 0, reviewed: 0,
        labelers: [],    // usernames
        labelerIds: [],  // numeric labeler_id strings
        batch_status: b.batch_status || null,
        submitted_by: b.submitted_by || null,
        decided_by:   b.decided_by   || null,
        tags: b.tags ? b.tags.split(",").filter(Boolean) : [],
      };
    }
    batchMap[b.batch].done     += b.done;
    batchMap[b.batch].skip     += b.skip;
    batchMap[b.batch].undone   += b.undone;
    batchMap[b.batch].defer    += (b.defer  || 0);
    batchMap[b.batch].accepted += (b.accepted || 0);
    batchMap[b.batch].rejected += (b.rejected || 0);
    batchMap[b.batch].reviewed += (b.reviewed || 0);
    // Use the first non-null batch_status
    if (!batchMap[b.batch].batch_status && b.batch_status)
      batchMap[b.batch].batch_status = b.batch_status;
    if (b.username)   batchMap[b.batch].labelers.push(b.username);
    if (b.labeler_id) batchMap[b.batch].labelerIds.push(String(b.labeler_id));
  }
  const allBatches = Object.values(batchMap).sort((a, b) => a.batch_id - b.batch_id);

  // Batch action handler
  const batchAction = useCallback(async (batchId, action) => {
    try {
      await api.post("/seg_labeling/batch_action", { batch_id: batchId, action });
      // Refresh
      const res = await api.get("/seg_labeling/sup/batch_overview");
      setBatches(res.data.batches || []);
    } catch (err) {
      console.error("Batch action failed:", err);
      alert(err?.response?.data?.detail || "Action failed");
    }
  }, []);

  const handleTagAdd = useCallback(async (batchId, tagObj) => {
    const tag = (tagObj.text || "").trim();
    if (!tag) return;
    try {
      await api.post("/seg_labeling/add_tag", { batch_id: batchId, tag });
      setBatches(prev => prev.map(b =>
        b.batch === batchId ? { ...b, tags: b.tags ? b.tags + "," + tag : tag } : b
      ));
    } catch (err) { console.error("Failed to add tag", err); }
  }, []);

  const handleTagDelete = useCallback(async (batchId, index, currentTags) => {
    const tag = currentTags[index];
    if (!tag) return;
    try {
      await api.post("/seg_labeling/remove_tag", { batch_id: batchId, tag });
      setBatches(prev => prev.map(b => {
        if (b.batch !== batchId) return b;
        const arr = (b.tags || "").split(",").filter(Boolean);
        arr.splice(index, 1);
        return { ...b, tags: arr.join(",") };
      }));
    } catch (err) { console.error("Failed to remove tag", err); }
  }, []);

  const total = allBatches.reduce((s, b) => ({
    done: s.done + b.done, skip: s.skip + b.skip, undone: s.undone + b.undone,
  }), { done: 0, skip: 0, undone: 0 });
  const grandTotal = total.done + total.skip + total.undone;
  const donePct = grandTotal ? Math.round((total.done / grandTotal) * 100) : 0;

  const filtered = allBatches.filter(b => {
    const bt = b.done + b.skip + b.undone;
    const labelOk =
      labelFilter === "done"     ? b.undone === 0 && bt > 0 :
      labelFilter === "progress" ? b.undone > 0 && (b.done + b.skip) > 0 : true;
    const rv = b.reviewed || 0;
    const reviewOk =
      reviewFilter === "progress"   ? rv > 0 && rv < bt :
      reviewFilter === "done"       ? bt > 0 && rv >= bt :
      reviewFilter === "unreviewed" ? rv === 0 : true;
    const bs = b.batch_status;
    const subOk =
      submissionFilter === "submitted" ? bs === "submitted" :
      submissionFilter === "accepted"  ? bs === "accepted"  :
      submissionFilter === "rejected"  ? bs === "rejected"  :
      submissionFilter === "none"      ? !bs               : true;
    const s = search.trim().toLowerCase();
    const matchSearch = !s ||
      String(b.batch_id) === s ||
      b.labelers.some(l => l.toLowerCase() === s) ||
      b.labelerIds.some(id => id === s);

    const w = workerSearch.trim().toLowerCase();
    const matchWorker = !w ||
      b.labelers.some(l => l.toLowerCase() === w) ||
      b.labelerIds.some(id => id === w);
    const from = rangeFrom !== "" ? parseInt(rangeFrom, 10) : null;
    const to   = rangeTo   !== "" ? parseInt(rangeTo,   10) : null;
    const matchRange = (from === null || b.batch_id >= from) && (to === null || b.batch_id <= to);
    return labelOk && reviewOk && subOk && matchSearch && matchWorker && matchRange;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageStart  = (currentPage - 1) * PAGE_SIZE;
  const paginated  = filtered.slice(pageStart, pageStart + PAGE_SIZE);

  const tagSuggestions = Array.from(new Set(allBatches.flatMap(b => b.tags || [])))
    .map(t => ({ id: t, text: t }));
  const canEditTags = role === "supervisor" || role === "admin" || role === "boss";

  return (
    <div className="sbl-page">
      {/* Header */}
      <div className="sbl-header">
        <div className="sbl-header-left">
          <h1 className="sbl-title">All Batches</h1>
          <p className="sbl-subtitle">Supervisor review</p>
        </div>
        <div className="sbl-overview">
          <div className="sbl-ring-wrap">
            <svg viewBox="0 0 36 36" className="sbl-ring">
              <circle cx="18" cy="18" r="15.9" className="sbl-ring-bg" />
              <circle cx="18" cy="18" r="15.9" className="sbl-ring-fill"
                strokeDasharray={`${donePct} ${100 - donePct}`} strokeDashoffset="25" />
            </svg>
            <span className="sbl-ring-label">{donePct}%</span>
          </div>
          <div className="sbl-stats">
            {[
              { label: "Total",   value: grandTotal,   cls: ""           },
              { label: "Done",    value: total.done,   cls: "stat-done"  },
              { label: "Skip",    value: total.skip,   cls: "stat-skip"  },
              { label: "Undone",  value: total.undone, cls: "stat-undone"},
              { label: "Batches", value: `${allBatches.filter(b => b.undone === 0).length}/${allBatches.length}`, cls: "" },
            ].map(s => (
              <div key={s.label} className={`sbl-stat ${s.cls}`}>
                <span className="sbl-stat-value">{s.value}</span>
                <span className="sbl-stat-label">{s.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Worker + batch range row ── */}
      <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "#64748b",
          textTransform: "uppercase", letterSpacing: ".07em" }}>Find</span>
        <input
          placeholder="Worker ID / username"
          value={workerSearch}
          onChange={e => setWorkerSearch(e.target.value)}
          style={{ background: "#0d1526", border: "1px solid #1e293b", color: "#f1f5f9",
            borderRadius: 6, padding: "4px 10px", fontSize: "0.8rem", width: 170, outline: "none" }}
        />
        <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "#64748b",
          textTransform: "uppercase", letterSpacing: ".07em" }}>Batch</span>
        <input
          type="number" placeholder="From"
          value={rangeFrom}
          onChange={e => setRangeFrom(e.target.value)}
          style={{ background: "#0d1526", border: "1px solid #1e293b", color: "#f1f5f9",
            borderRadius: 6, padding: "4px 8px", fontSize: "0.8rem", width: 80, outline: "none" }}
        />
        <span style={{ color: "#475569", fontSize: "0.75rem" }}>–</span>
        <input
          type="number" placeholder="To"
          value={rangeTo}
          onChange={e => setRangeTo(e.target.value)}
          style={{ background: "#0d1526", border: "1px solid #1e293b", color: "#f1f5f9",
            borderRadius: 6, padding: "4px 8px", fontSize: "0.8rem", width: 80, outline: "none" }}
        />
        {(workerSearch || rangeFrom || rangeTo) && (
          <button onClick={() => { setWorkerSearch(""); setRangeFrom(""); setRangeTo(""); }}
            style={{ background: "none", border: "none", color: "#64748b", cursor: "pointer",
              fontSize: "0.75rem" }}>✕ Clear</button>
        )}
      </div>

      {/* Toolbar — three filter rows */}
      <div style={{ marginBottom: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        {/* Submission filter (admin/boss only) */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "#64748b",
            textTransform: "uppercase", letterSpacing: ".07em", minWidth: 50 }}>Status</span>
          <div className="sbl-filters">
            {[
              { key: "all",       label: "All",        count: allBatches.length },
              { key: "none",      label: "Not submitted", count: allBatches.filter(b => !b.batch_status).length },
              { key: "submitted", label: "Submitted",  count: allBatches.filter(b => b.batch_status === "submitted").length },
              { key: "accepted",  label: "Accepted",   count: allBatches.filter(b => b.batch_status === "accepted").length },
              { key: "rejected",  label: "Rejected",   count: allBatches.filter(b => b.batch_status === "rejected").length },
            ].map(f => (
              <button key={f.key} type="button"
                className={`sbl-filter-btn${submissionFilter === f.key ? " active" : ""}`}
                onClick={() => setSubmissionFilter(f.key)}>
                {f.label}<span className="sbl-filter-count">{f.count}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Label filter */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "#64748b",
            textTransform: "uppercase", letterSpacing: ".07em", minWidth: 50 }}>Label</span>
          <div className="sbl-filters">
            {[
              { key: "all",      label: "All",         count: allBatches.length },
              { key: "progress", label: "In progress", count: allBatches.filter(b => b.undone > 0 && (b.done+b.skip) > 0).length },
              { key: "done",     label: "Completed",   count: allBatches.filter(b => b.undone === 0 && (b.done+b.skip) > 0).length },
            ].map(f => (
              <button key={f.key} type="button"
                className={`sbl-filter-btn${labelFilter === f.key ? " active" : ""}`}
                onClick={() => setLabelFilter(f.key)}>
                {f.label}<span className="sbl-filter-count">{f.count}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Review filter + search + pager */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "#64748b",
            textTransform: "uppercase", letterSpacing: ".07em", minWidth: 50 }}>Review</span>
          <div className="sbl-filters">
            {[
              { key: "all",        label: "All",          count: allBatches.length },
              { key: "progress",   label: "In progress",  count: allBatches.filter(b => { const t=b.done+b.skip+b.undone, rv=b.reviewed||0; return rv > 0 && rv < t; }).length },
              { key: "done",       label: "Completed",    count: allBatches.filter(b => { const t=b.done+b.skip+b.undone, rv=b.reviewed||0; return t > 0 && rv >= t; }).length },
              { key: "unreviewed", label: "Unreviewed",   count: allBatches.filter(b => (b.reviewed||0) === 0).length },
            ].map(f => (
              <button key={f.key} type="button"
                className={`sbl-filter-btn${reviewFilter === f.key ? " active" : ""}`}
                onClick={() => setReviewFilter(f.key)}>
                {f.label}<span className="sbl-filter-count">{f.count}</span>
              </button>
            ))}
          </div>
          <input className="form-control form-control-sm ms-auto"
            style={{ width: 160, background: "#0d1526", border: "1px solid #1e293b", color: "#f1f5f9" }}
            placeholder="Search batch / labeler…"
            value={search} onChange={e => setSearch(e.target.value)} />
          {totalPages > 1 && (
            <div className="sbl-pager">
              <button className="sbl-pager-btn" disabled={currentPage <= 1} onClick={() => setCurrentPage(p => p - 1)}>‹</button>
              <span className="sbl-pager-info">{currentPage} / {totalPages}</span>
              <button className="sbl-pager-btn" disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => p + 1)}>›</button>
            </div>
          )}
        </div>
      </div>

      {/* Grid */}
      <div className="sbl-grid">
        {paginated.length === 0 && <div className="sbl-empty">No batches match.</div>}
        {paginated.map(batch => {
          const bt       = batch.done + batch.skip + batch.undone;
          const donePc   = bt ? (batch.done / bt) * 100 : 0;
          const skipPc   = bt ? (batch.skip / bt) * 100 : 0;
          const isDone   = batch.undone === 0 && bt > 0;

          // Review stats
          const reviewed   = batch.reviewed   || 0;
          const accepted   = batch.accepted   || 0;
          const rejected   = batch.rejected   || 0;
          const acceptRate = reviewed > 0 ? Math.round((accepted / reviewed) * 100) : null;
          const acceptPc   = bt ? (accepted / bt) * 100 : 0;
          const rejectPc   = bt ? (rejected / bt) * 100 : 0;

          // Submission status
          const bs     = batch.batch_status;
          const locked = bs === "submitted" || bs === "accepted";
          const cardBg = bs === "submitted" ? "rgba(37,99,235,.12)"  :
                         bs === "accepted"  ? "rgba(34,197,94,.10)"  :
                         bs === "rejected"  ? "rgba(239,68,68,.10)"  : undefined;
          const cardBorder = bs === "submitted" ? "#2563eb66" :
                             bs === "accepted"  ? "#22c55e66" :
                             bs === "rejected"  ? "#ef444466" : undefined;

          return (
            <div key={batch.batch_id}
              className={`sbl-card${isDone && !bs ? " sbl-card--done" : ""}`}
              style={cardBg ? { background: cardBg, borderColor: cardBorder } : undefined}>
              <div className="sbl-card-top">
                <span className="sbl-card-id">#{batch.batch_id}</span>
                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  {isDone && <span className="sbl-done-badge">✓ Done</span>}
                  {acceptRate !== null && (
                    <span style={{
                      fontSize: "0.65rem", fontWeight: 700, borderRadius: 999,
                      padding: "1px 7px",
                      background: acceptRate >= 80 ? "rgba(74,222,128,.15)" : acceptRate >= 50 ? "rgba(251,191,36,.12)" : "rgba(248,113,113,.12)",
                      color: acceptRate >= 80 ? "#4ade80" : acceptRate >= 50 ? "#fbbf24" : "#f87171",
                    }}>{acceptRate}% ✓</span>
                  )}
                </div>
              </div>

              {batch.labelers.length > 0 && (
                <div style={{ fontSize: "0.68rem", color: "#64748b", marginBottom: 4,
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {batch.labelers.join(", ")}
                </div>
              )}

              {/* ── Labeling progress ── */}
              <ProgressBlock
                label="Label"
                total={bt}
                segments={[
                  { value: batch.done,       color: "#22c55e", name: "done"  },
                  { value: batch.skip,       color: "#f59e0b", name: "skip"  },
                  { value: batch.defer || 0, color: "#7c3aed", name: "later" },
                  { value: batch.undone,     color: "#334155", name: "left"  },
                ]}
              />

              {/* ── Review progress ── */}
              <ProgressBlock
                label="Review"
                total={bt}
                segments={[
                  { value: accepted,       color: "#22c55e", name: "✓"    },
                  { value: rejected,       color: "#ef4444", name: "✗"    },
                  { value: bt - reviewed,  color: "#334155", name: "?"    },
                ]}
              />

              {/* Row 1: Review + Submit/Unsubmit (non-boss admin only) */}
              <div style={{ display: "flex", gap: 5, marginTop: 8 }}>
                {(!locked || isAdmin) && (
                  <button type="button" className="sbl-label-btn" style={{ flex: 1 }}
                    onClick={() => navigate(`/sup/reviewing/${batch.batch_id}`)}>
                    Review
                  </button>
                )}
                {isAdmin && !isBoss && (
                  bs === "submitted" ? (
                    <button type="button" className="sbl-label-btn" style={{ flex: 1,
                      borderColor: "#334155", background: "#1e293b", color: "#94a3b8" }}
                      onClick={() => batchAction(batch.batch_id, "unsubmit")}>
                      Unsubmit
                    </button>
                  ) : bs !== "accepted" && (
                    <button type="button" className="sbl-label-btn" style={{ flex: 1,
                      borderColor: "#2563eb", background: "rgba(37,99,235,.15)", color: "#60a5fa" }}
                      onClick={() => batchAction(batch.batch_id, "submit")}>
                      Submit
                    </button>
                  )
                )}
              </div>

              {/* Row 2: Accept / Reject — boss only, on submitted batches */}
              {isBoss && bs === "submitted" && (
                <div style={{ display: "flex", gap: 5, marginTop: 5 }}>
                  <button type="button" className="sbl-label-btn" style={{ flex: 1,
                    borderColor: "#16a34a", background: "rgba(34,197,94,.15)", color: "#4ade80" }}
                    onClick={() => batchAction(batch.batch_id, "accept")}>
                    ✓ Accept
                  </button>
                  <button type="button" className="sbl-label-btn" style={{ flex: 1,
                    borderColor: "#dc2626", background: "rgba(239,68,68,.15)", color: "#f87171" }}
                    onClick={() => batchAction(batch.batch_id, "reject")}>
                    ✗ Reject
                  </button>
                </div>
              )}

              {/* Tags */}
              {canEditTags && (
                <div onClick={e => e.stopPropagation()} style={{ marginTop: 8 }}>
                  <ReactTags
                    tags={(batch.tags || []).map(t => ({ id: t, text: t }))}
                    suggestions={tagSuggestions}
                    handleDelete={i => handleTagDelete(batch.batch_id, i, batch.tags || [])}
                    handleAddition={tag => handleTagAdd(batch.batch_id, tag)}
                    delimiters={[188, 13]}
                    placeholder="Add tag…"
                    minQueryLength={1}
                    allowDragDrop={false}
                    autofocus={false}
                    classNames={{
                      tags: "sbl-react-tags", tagInput: "sbl-tag-input-wrap",
                      tagInputField: "sbl-tag-input-field", selected: "sbl-tags-selected",
                      tag: "sbl-tag", remove: "sbl-tag-remove",
                      suggestions: "sbl-tag-suggestions", activeSuggestion: "sbl-tag-suggestion-active",
                    }}
                  />
                </div>
              )}

              {/* Lock indicator */}
              {locked && (
                <div style={{ fontSize: "0.65rem", color: bs === "submitted" ? "#60a5fa" : "#4ade80",
                  marginTop: 4, textAlign: "center", fontWeight: 600 }}>
                  🔒 {bs === "submitted" ? "Submitted" : "Accepted"}
                  {bs === "submitted" && batch.submitted_by ? ` by ${batch.submitted_by}` :
                   bs === "accepted"  && batch.decided_by   ? ` by ${batch.decided_by}`   : ""}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
