import React, { useState, useEffect } from "react";
import "./SegMaskList.css";

const MASK_COLORS = [
  [255, 82,  82 ],
  [82,  255, 107],
  [82,  166, 255],
  [255, 200, 82 ],
  [200, 82,  255],
  [82,  255, 220],
  [255, 140, 82 ],
  [140, 255, 82 ],
  [82,  220, 255],
  [255, 82,  200],
  [255, 255, 82 ],
  [82,  82,  255],
];

export const PAGE_SIZE = 30;
const COLS = 3;

function rgb(idx) {
  const [r, g, b] = MASK_COLORS[idx % MASK_COLORS.length];
  return `rgb(${r},${g},${b})`;
}

// ── Bin button ────────────────────────────────────────────────────────────────

function BinIcon({ onRemove }) {
  return (
    <button
      type="button"
      className="seg-mask-bin-btn"
      title="Remove mask"
      aria-label="Remove mask"
      onClick={(e) => { e.stopPropagation(); onRemove?.(); }}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none"
           stroke="currentColor" strokeWidth="2.2"
           strokeLinecap="round" strokeLinejoin="round">
        <polyline points="3 6 5 6 21 6" />
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        <line x1="10" y1="11" x2="10" y2="17" />
        <line x1="14" y1="11" x2="14" y2="17" />
      </svg>
    </button>
  );
}

// ── Grid cell ─────────────────────────────────────────────────────────────────

function MaskCell({ idx, colorIdx, color, isSelected, isHovered, onSelectMask, onHoverMask, onRemoveMask }) {
  const [r, g, b] = MASK_COLORS[colorIdx % MASK_COLORS.length];

  return (
    <div
      role="button"
      tabIndex={0}
      className={`seg-mask-cell${isSelected ? " selected" : ""}${isHovered ? " hovered" : ""}`}
      style={{ "--mask-color": color }}
      onClick={() => onSelectMask?.(isSelected ? null : idx)}
      onKeyDown={(e) => e.key === "Enter" && onSelectMask?.(isSelected ? null : idx)}
      onMouseEnter={() => onHoverMask?.(idx)}
      onMouseLeave={() => onHoverMask?.(null)}
    >
      {/* colour swatch fills top portion */}
      <div
        className="seg-mask-cell-swatch"
        style={{ background: `rgba(${r},${g},${b},${isSelected ? 0.35 : isHovered ? 0.28 : 0.18})` }}
      >
        <span
          className="seg-mask-cell-dot"
          style={{ background: `rgba(${r},${g},${b},0.9)` }}
        />
      </div>

      <span className="seg-mask-cell-label">#{colorIdx + 1}</span>

      {onRemoveMask && <BinIcon onRemove={() => onRemoveMask(idx)} />}
    </div>
  );
}

// ── Pagination bar ────────────────────────────────────────────────────────────

function Pager({ page, totalPages, onPage }) {
  if (totalPages <= 1) return null;
  return (
    <div className="seg-mask-pager">
      <button
        className="seg-mask-pager-btn"
        disabled={page === 0}
        onClick={() => onPage(page - 1)}
        aria-label="Previous page"
      >‹</button>
      <span className="seg-mask-pager-info">{page + 1} / {totalPages}</span>
      <button
        className="seg-mask-pager-btn"
        disabled={page === totalPages - 1}
        onClick={() => onPage(page + 1)}
        aria-label="Next page"
      >›</button>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function SegMaskList({
  predRles = [],
  selectedMaskIndex,
  onSelectMask,
  hoveredMaskIndex,
  onHoverMask,
  onRemoveMask,
  onRemoveAll,
  page = 0,
  onPageChange,
  masksVisible = true,
  onToggleMasks,
}) {
  const [maskIdInput, setMaskIdInput] = useState("");
  const totalPages = Math.ceil(predRles.length / PAGE_SIZE);
  const setPage = (p) => onPageChange?.(p);

  // When filter active, clear it if masks reload
  useEffect(() => { setMaskIdInput(""); }, [predRles.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset to last valid page when list shrinks
  useEffect(() => {
    if (page > 0 && page >= totalPages) onPageChange?.(Math.max(0, totalPages - 1));
  }, [page, totalPages]); // eslint-disable-line react-hooks/exhaustive-deps

  // Jump to page containing the selected mask
  useEffect(() => {
    if (selectedMaskIndex != null) {
      onPageChange?.(Math.floor(selectedMaskIndex / PAGE_SIZE));
    }
  }, [selectedMaskIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!predRles.length) {
    return (
      <div className="seg-mask-list-panel">
        <div className="seg-mask-list-header">
          <span className="seg-mask-list-label">Masks</span>
        </div>
        <div className="seg-mask-list-empty">No masks for this image.</div>
      </div>
    );
  }

  // Filter logic: if input is set, search all masks; else paginate
  const filterNum   = maskIdInput.trim() !== "" ? parseInt(maskIdInput.trim(), 10) : null;
  const isFiltering = filterNum !== null && !isNaN(filterNum);
  const filteredRles = isFiltering
    ? predRles.reduce((acc, rle, idx) => {
        const colorIdx = rle?.mask_index ?? idx;
        if (colorIdx + 1 === filterNum) acc.push({ rle, idx }); // match displayed label #N
        return acc;
      }, [])
    : null;
  const start    = isFiltering ? 0 : page * PAGE_SIZE;
  const pageRles = isFiltering
    ? filteredRles.map(({ rle }) => rle)
    : predRles.slice(start, start + PAGE_SIZE);
  const pageIdxMap = isFiltering
    ? filteredRles.map(({ idx }) => idx)
    : null;

  return (
    <div className="seg-mask-list-panel">
      {/* Header: count + pager always visible at top */}
      <div className="seg-mask-list-header">
        <span className="seg-mask-list-count">{predRles.length}</span>
        <span className="seg-mask-list-label">Masks</span>

        {/* Hide/show toggle */}
        <button
          type="button"
          title={`${masksVisible ? "Hide" : "Show"} masks (H)`}
          onClick={onToggleMasks}
          style={{
            background: masksVisible ? "rgba(99,102,241,.18)" : "rgba(100,116,139,.15)",
            border: `1px solid ${masksVisible ? "#6366f1" : "#334155"}`,
            borderRadius: 6, color: masksVisible ? "#a5b4fc" : "#64748b",
            cursor: "pointer", fontSize: "0.7rem", fontWeight: 700,
            padding: "2px 8px", transition: "all .12s", lineHeight: 1.6,
          }}
        >
          {masksVisible ? "👁 Hide" : "👁 Show"}
        </button>

        {/* Delete selected */}
        <button
          type="button"
          title="Delete selected mask (Delete / Backspace)"
          disabled={selectedMaskIndex == null}
          onClick={() => selectedMaskIndex != null && onRemoveMask?.(selectedMaskIndex)}
          style={{
            background: selectedMaskIndex != null ? "rgba(248,113,113,.15)" : "transparent",
            border: `1px solid ${selectedMaskIndex != null ? "#f87171" : "#334155"}`,
            borderRadius: 6,
            color: selectedMaskIndex != null ? "#f87171" : "#475569",
            cursor: selectedMaskIndex != null ? "pointer" : "default",
            fontSize: "0.7rem", fontWeight: 700,
            padding: "2px 7px", transition: "all .12s", lineHeight: 1.6,
          }}
        >
          🗑 Del
        </button>

        {/* Remove all */}
        <button
          type="button"
          title="Remove all masks"
          onClick={onRemoveAll}
          style={{
            background: "rgba(248,113,113,.10)",
            border: "1px solid #7f1d1d",
            borderRadius: 6, color: "#fca5a5",
            cursor: "pointer", fontSize: "0.7rem", fontWeight: 700,
            padding: "2px 7px", transition: "all .12s", lineHeight: 1.6,
          }}
        >
          🗑 All
        </button>

        {totalPages > 1 && !isFiltering && (
          <div className="seg-mask-pager" style={{ marginLeft: "auto", padding: 0, border: "none" }}>
            <button
              className="seg-mask-pager-btn"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
              aria-label="Previous page"
            >‹</button>
            <span className="seg-mask-pager-info">{page + 1} / {totalPages}</span>
            <button
              className="seg-mask-pager-btn"
              disabled={page === totalPages - 1}
              onClick={() => setPage(page + 1)}
              aria-label="Next page"
            >›</button>
          </div>
        )}
      </div>

      {/* Mask ID filter input */}
      <div style={{ padding: "5px 8px", borderBottom: "1px solid #1e293b" }}>
        <input
          type="number"
          placeholder="Filter by mask # …"
          value={maskIdInput}
          onChange={e => setMaskIdInput(e.target.value)}
          style={{
            width: "100%", background: "#0a1020", border: "1px solid #1e293b",
            borderRadius: 6, color: "#f1f5f9", fontSize: "0.78rem",
            padding: "4px 8px", outline: "none", boxSizing: "border-box",
            borderColor: isFiltering ? "#6366f1" : "#1e293b",
          }}
        />
        {isFiltering && (
          <div style={{ fontSize: "0.65rem", color: filteredRles.length ? "#a5b4fc" : "#f87171",
            marginTop: 2, paddingLeft: 2 }}>
            {filteredRles.length ? `${filteredRles.length} match` : "No match"}
          </div>
        )}
      </div>

      <div className="seg-mask-grid">
        {pageRles.map((rle, pageIdx) => {
          const idx = pageIdxMap ? pageIdxMap[pageIdx] : start + pageIdx;
          const colorIdx   = rle?.mask_index ?? idx;
          const color      = rgb(colorIdx);
          const isSelected = selectedMaskIndex === idx;
          const isHovered  = hoveredMaskIndex  === idx;

          return (
            <MaskCell
              key={colorIdx}
              idx={idx}
              colorIdx={colorIdx}
              color={color}
              isSelected={isSelected}
              isHovered={isHovered}
              onSelectMask={onSelectMask}
              onHoverMask={onHoverMask}
              onRemoveMask={onRemoveMask}
            />
          );
        })}

        {Array.from({ length: (COLS - (pageRles.length % COLS)) % COLS }).map((_, i) => (
          <div key={`pad-${i}`} className="seg-mask-cell-pad" />
        ))}
      </div>
    </div>
  );
}
