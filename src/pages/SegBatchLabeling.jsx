import React, { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { WithContext as ReactTags } from "react-tag-input";
import api from "../api";
import "./SegBatchLabeling.css";
import "./tags.css";

const PAGE_SIZE = 30;

const FILTERS = [
  { key: "all",    label: "All"    },
  { key: "undone", label: "In progress" },
  { key: "done",   label: "Completed" },
];

export default function SegBatchLabeling() {
  const [metadata, setMetadata]   = useState([]);
  const [progress, setProgress]   = useState({ done: 0, skip: 0, undone: 0 });
  const [filter, setFilter]       = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const navigate = useNavigate();

  const fetchMetadata = useCallback(() => {
    api.get("/seg_labeling/get_metadata_batch_status").then((res) => {
      setMetadata(res.data.metadata || []);
      setProgress(res.data.overal_process || { done: 0, skip: 0, undone: 0 });
    });
  }, []);

  useEffect(() => { fetchMetadata(); }, [fetchMetadata]);
  useEffect(() => { setCurrentPage(1); }, [filter]);

  // ── Tags ──────────────────────────────────────────────────────────────────
  const handleTagDelete = async (batchId, index) => {
    const batch = metadata.find(b => b.batch_id === batchId);
    if (!batch) return;
    const tag = batch.tags[index];
    try {
      await api.post("/seg_labeling/remove_tag", { batch_id: batchId, tag });
      setMetadata(prev => prev.map(b =>
        b.batch_id === batchId ? { ...b, tags: b.tags.filter((_, i) => i !== index) } : b
      ));
    } catch (err) { console.error("Failed to remove tag", err); }
  };

  const handleTagAdd = async (batchId, tagObj) => {
    const tag = (tagObj.text || "").trim();
    if (!tag) return;
    try {
      await api.post("/seg_labeling/add_tag", { batch_id: batchId, tag });
      setMetadata(prev => prev.map(b =>
        b.batch_id === batchId ? { ...b, tags: [...(b.tags || []), tag] } : b
      ));
    } catch (err) { console.error("Failed to add tag", err); }
  };

  const tagSuggestions = Array.from(new Set(metadata.flatMap(b => b.tags || [])))
    .map(t => ({ id: t, text: t }));

  const total = (progress.done ?? 0) + (progress.skip ?? 0) + (progress.undone ?? 0) + (progress.defer ?? 0);
  const donePct = total ? Math.round((progress.done / total) * 100) : 0;

  const filtered = metadata.filter((b) => {
    const acted = b.done + b.skip + (b.defer || 0);
    if (filter === "done")   return b.undone === 0;
    if (filter === "undone") return b.undone > 0 && acted > 0;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageStart  = (currentPage - 1) * PAGE_SIZE;
  const paginated  = filtered.slice(pageStart, pageStart + PAGE_SIZE);

  return (
    <div className="sbl-page">
      {/* ── Header ──────────────────────────────────────────────── */}
      <div className="sbl-header">
        <div className="sbl-header-left">
          <h1 className="sbl-title">My Batches</h1>
          <p className="sbl-subtitle">Segmentation labeling</p>
        </div>

        {/* Overall progress ring + stats */}
        <div className="sbl-overview">
          <div className="sbl-ring-wrap">
            <svg viewBox="0 0 36 36" className="sbl-ring">
              <circle cx="18" cy="18" r="15.9" className="sbl-ring-bg" />
              <circle
                cx="18" cy="18" r="15.9"
                className="sbl-ring-fill"
                strokeDasharray={`${donePct} ${100 - donePct}`}
                strokeDashoffset="25"
              />
            </svg>
            <span className="sbl-ring-label">{donePct}%</span>
          </div>

          <div className="sbl-stats">
            {[
              { label: "Total",   value: total,           cls: ""           },
              { label: "Done",    value: progress.done,   cls: "stat-done"  },
              { label: "Skip",    value: progress.skip,   cls: "stat-skip"  },
              { label: "Undone",  value: progress.undone, cls: "stat-undone"},
              { label: "Batches", value: `${metadata.filter(b => b.undone === 0).length}/${metadata.length}`, cls: "" },
            ].map(s => (
              <div key={s.label} className={`sbl-stat ${s.cls}`}>
                <span className="sbl-stat-value">{s.value}</span>
                <span className="sbl-stat-label">{s.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Toolbar ─────────────────────────────────────────────── */}
      <div className="sbl-toolbar">
        <div className="sbl-filters">
          {FILTERS.map(f => (
            <button
              key={f.key}
              type="button"
              className={`sbl-filter-btn${filter === f.key ? " active" : ""}`}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
              <span className="sbl-filter-count">
                {              f.key === "all"    ? metadata.length :
                 f.key === "done"   ? metadata.filter(b => b.undone === 0).length :
                                      metadata.filter(b => b.undone > 0 && (b.done + b.skip) > 0).length}
              </span>
            </button>
          ))}
        </div>

        {totalPages > 1 && (
          <div className="sbl-pager">
            <button className="sbl-pager-btn" disabled={currentPage <= 1}
              onClick={() => setCurrentPage(p => p - 1)}>‹</button>
            <span className="sbl-pager-info">{currentPage} / {totalPages}</span>
            <button className="sbl-pager-btn" disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage(p => p + 1)}>›</button>
          </div>
        )}
      </div>

      {/* ── Top pager ───────────────────────────────────────────── */}
      {totalPages > 1 && (
        <div className="sbl-pager" style={{ justifyContent: "flex-start", marginBottom: 12 }}>
          <button className="sbl-pager-btn" disabled={currentPage <= 1}
            onClick={() => setCurrentPage(p => p - 1)}>‹</button>
          <span className="sbl-pager-info">{currentPage} / {totalPages}</span>
          <button className="sbl-pager-btn" disabled={currentPage >= totalPages}
            onClick={() => setCurrentPage(p => p + 1)}>›</button>
        </div>
      )}

      {/* ── Batch grid ──────────────────────────────────────────── */}
      <div className="sbl-grid">
        {paginated.length === 0 && (
          <div className="sbl-empty">No batches match this filter.</div>
        )}
        {paginated.map((batch) => {
          const bDefer = batch.defer || 0;
          const bt     = batch.done + batch.skip + batch.undone + bDefer;
          const donePc  = bt ? (batch.done  / bt) * 100 : 0;
          const skipPc  = bt ? (batch.skip  / bt) * 100 : 0;
          const deferPc = bt ? (bDefer       / bt) * 100 : 0;
          const isDone  = batch.undone === 0 && bt > 0;

          return (
            <div
              key={batch.batch_id}
              className={`sbl-card${isDone ? " sbl-card--done" : ""}`}
            >
              <div className="sbl-card-top">
                <span className="sbl-card-id">#{batch.batch_id}</span>
                {isDone && <span className="sbl-done-badge">✓ Done</span>}
              </div>

              <button
                type="button"
                className="sbl-label-btn"
                onClick={() => navigate(`/labeling/${batch.batch_id}`)}
              >
                Label
              </button>

              <div className="sbl-card-counts">
                <span className="sbl-count done">{batch.done}<small>done</small></span>
                <span className="sbl-count skip">{batch.skip}<small>skip</small></span>
                {bDefer > 0 && <span className="sbl-count" style={{ color: "#c084fc" }}>{bDefer}<small>later</small></span>}
                <span className="sbl-count undone">{batch.undone}<small>left</small></span>
              </div>

              <div className="sbl-card-bar">
                <div className="sbl-bar-fill done"  style={{ width: `${donePc}%` }} />
                <div className="sbl-bar-fill skip"  style={{ width: `${skipPc}%` }} />
                <div className="sbl-bar-fill" style={{ width: `${deferPc}%`, background: "#7c3aed" }} />
              </div>

              {/* Tags */}
              <div
                className="sbl-tags-wrap"
                onClick={e => e.stopPropagation()}
              >
                <ReactTags
                  tags={(batch.tags || []).map(t => ({ id: t, text: t }))}
                  suggestions={tagSuggestions}
                  handleDelete={i => handleTagDelete(batch.batch_id, i)}
                  handleAddition={tag => handleTagAdd(batch.batch_id, tag)}
                  delimiters={[188, 13]}
                  placeholder="Add tag…"
                  minQueryLength={1}
                  allowDragDrop={false}
                  autofocus={false}
                  classNames={{
                    tags: "sbl-react-tags",
                    tagInput: "sbl-tag-input-wrap",
                    tagInputField: "sbl-tag-input-field",
                    selected: "sbl-tags-selected",
                    tag: "sbl-tag",
                    remove: "sbl-tag-remove",
                    suggestions: "sbl-tag-suggestions",
                    activeSuggestion: "sbl-tag-suggestion-active",
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
