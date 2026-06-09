import React, { useEffect, useState, useCallback, useRef } from "react";
import { useParams } from "react-router-dom";
import api from "../api";
import { auth } from "../auth";
import SegImageCanvas from "../components/SegImageCanvas";
import SegMaskList, { PAGE_SIZE } from "../components/SegMaskList";
import SegDiscussion from "../components/SegDiscussion";
import { saveProgressCache, loadProgressCache } from "../utils/cacheUtils";
import { logAction as trackAction } from "../utils/actionLogger";
import "./Labeling.css";
import "./SegLabelingPage.css";

export default function SegLabelingPage() {
  const isLabeler = auth.getRole() === "labeler";
  const { batch_id: batchId } = useParams();
  const [metadata, setMetadata] = useState([]);
  const [userId, setUserId] = useState(null);
  const [batchIdNum, setBatchIdNum] = useState(null);
  const [pageStatus, setPageStatus] = useState("Beginning");
  const [accessError, setAccessError] = useState(null);
  const [currentId, setCurrentId] = useState(0);
  const [selectedTaskStatus, setSelectedTaskStatus] = useState("all");
  const [reviewFilter, setReviewFilter]             = useState("all"); // all|accept|reject
  const [inputId, setInputId] = useState(0);
  const [selectedMaskIndex, setSelectedMaskIndex] = useState(null);
  const [hoveredMaskIndex, setHoveredMaskIndex] = useState(null);
  const [maskPage, setMaskPage]         = useState(0);
  const [masksVisible, setMasksVisible] = useState(true);
  const [maskOpacity, setMaskOpacity]   = useState(0.3);
  const masksVisibleRef   = useRef(true);
  useEffect(() => { masksVisibleRef.current = masksVisible; }, [masksVisible]);
  const opacityLogTimer = useRef(null);

  const fetchBatchRef = useRef(null);
  const currentBatchRef = useRef(null);

  // Fetch metadata once per batch
  useEffect(() => {
    if (!batchId) return;
    if (fetchBatchRef.current === batchId) return;
    fetchBatchRef.current = batchId;
    currentBatchRef.current = batchId;
    setPageStatus("Loading Metadata");
    const thisBatch = batchId;
    api
      .get(`/seg_labeling/get_metadata/${batchId}`)
      .then((res) => {
        if (currentBatchRef.current !== thisBatch) return;
        setMetadata(res.data.metadata || []);
        setUserId(res.data.user);
        setBatchIdNum(res.data.batch);
        const cached = loadProgressCache(thisBatch, selectedTaskStatus);
        setCurrentId(cached.currentId ?? 0);
        setInputId(cached.currentId ?? 0);
      })
      .catch((err) => {
        if (currentBatchRef.current !== thisBatch) return;
        const status = err?.response?.status;
        const detail = err?.response?.data?.detail || "Access denied";
        if (status === 403) setAccessError(detail);
        else console.error("Failed to load seg metadata:", err);
      })
      .finally(() => {
        if (currentBatchRef.current === thisBatch) {
          fetchBatchRef.current = null;
          setPageStatus("Ready");
        }
      });
  }, [batchId]);

  // Filtered list
  const filterData = metadata.filter((item) => {
    const labelOk = selectedTaskStatus === "all" || item.status === selectedTaskStatus;
    const reviewOk =
      reviewFilter === "accept" ? item.review_status === "accept" :
      reviewFilter === "reject" ? item.review_status === "reject" : true;
    return labelOk && reviewOk;
  });

  const progress = {
    done:     metadata.filter((m) => m.status === "done").length,
    skip:     metadata.filter((m) => m.status === "skip").length,
    undone:   metadata.filter((m) => m.status === "undone").length,
    defer:    metadata.filter((m) => m.status === "defer").length,
    accepted: metadata.filter((m) => m.review_status === "accept").length,
    rejected: metadata.filter((m) => m.review_status === "reject").length,
  };

  const currentExample = filterData[currentId] || {};

  // ── Flag toggle ────────────────────────────────────────────────────────────
  const handleFlag = useCallback(async () => {
    const qid = currentExample?.query_id;
    if (!qid) return;
    const isFlagged = currentExample.is_flagged;
    try {
      if (isFlagged) {
        await api.delete("/seg_labeling/flag", { data: { query_id: qid } });
      } else {
        await api.post("/seg_labeling/flag", { query_id: qid });
      }
      setMetadata(prev => prev.map(m =>
        m.query_id === qid ? { ...m, is_flagged: isFlagged ? 0 : 1 } : m
      ));
      trackAction(qid, "flag", { flagged: !isFlagged });
    } catch (err) { console.error("Flag failed:", err); }
  }, [currentExample]);

  // Reset mask selection, page, and opacity on item change + log initial mask state
  useEffect(() => {
    setSelectedMaskIndex(null);
    setHoveredMaskIndex(null);
    setMaskPage(0);
    setMaskOpacity(0.3);
    const qid = currentExample?.query_id;
    if (!qid) return;
    const masks = (currentExample?.rles ?? []).map(r => ({ mask_index: r.mask_index, rle: r.rle }));
    trackAction(qid, "session_start", { masks });
  }, [currentExample?.query_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Remove a mask — updates DB then reflects in local state
  // silent=true skips action logging (used for point-mode replacement)
  const handleRemoveMask = useCallback(async (maskIdx, silent = false) => {    const qid = currentExample?.query_id;
    if (qid == null) return;

    const rles      = currentExample.rles ?? [];
    const maskEntry = rles[maskIdx];
    const maskIndex = maskEntry?.mask_index ?? maskIdx; // original DB mask_index

    // Optimistic local update first so the UI feels instant
    setMetadata((prev) =>
      prev.map((item) => {
        if (item.query_id !== qid) return item;
        return { ...item, rles: item.rles.filter((_, i) => i !== maskIdx) };
      }),
    );

    setSelectedMaskIndex((prev) => {
      if (prev === null) return null;
      if (prev === maskIdx) return null;
      return prev > maskIdx ? prev - 1 : prev;
    });
    setHoveredMaskIndex((prev) => {
      if (prev === null) return null;
      if (prev === maskIdx) return null;
      return prev > maskIdx ? prev - 1 : prev;
    });

    if (!silent) trackAction(qid, "delete_mask", { mask_index: maskIndex, rle: maskEntry?.rle ?? null });

    // Persist to DB (non-blocking — if it fails we log but keep local state)
    try {
      await api.delete("/seg_labeling/delete_mask", {
        data: { query_id: qid, mask_index: maskIndex },
      });
    } catch (err) {
      console.error("Failed to delete mask from DB:", err);
    }
  }, [currentExample]);

  // Append a SAM2-predicted mask to the current example (local-only until saved)
  const handleAddMask = useCallback((maskItem) => {
    const qid = currentExample?.query_id;
    if (qid == null) return;
    setMetadata((prev) =>
      prev.map((item) => {
        if (item.query_id !== qid) return item;
        return { ...item, rles: [...(item.rles ?? []), maskItem] };
      }),
    );
  }, [currentExample?.query_id]);

  // Remove ALL masks for the current example
  const handleRemoveAll = useCallback(async () => {
    const qid = currentExample?.query_id;
    if (qid == null) return;
    const rlesSnapshot = currentExample?.rles ?? [];
    const count = rlesSnapshot.length;
    // Optimistic local update
    setMetadata((prev) =>
      prev.map((item) => item.query_id === qid ? { ...item, rles: [] } : item)
    );
    setSelectedMaskIndex(null);
    setHoveredMaskIndex(null);
    trackAction(qid, "delete_all_masks", {
      count,
      masks: rlesSnapshot.map(r => ({ mask_index: r.mask_index, rle: r.rle })),
    });
    try {
      await api.delete("/seg_labeling/delete_all_masks", { data: { query_id: qid } });
    } catch (err) {
      console.error("Failed to delete all masks:", err);
    }
  }, [currentExample?.query_id, currentExample?.rles?.length]);

  const navigate = useCallback(
    (dir) => {
      const qid = filterData[currentId]?.query_id;
      setCurrentId((prev) => {
        const next = dir === "next" ? Math.min(prev + 1, filterData.length - 1) : Math.max(prev - 1, 0);
        saveProgressCache(batchId, selectedTaskStatus, next);
        return next;
      });
      trackAction(qid, "navigate", { direction: dir });
    },
    [filterData, currentId, batchId, selectedTaskStatus],
  );

  const logAction = useCallback(
    async (status) => {
      if (!currentExample?.query_id) return;
      trackAction(currentExample.query_id, "label", { status });
      try {
        await api.post("/seg_labeling/query_log", {
          query_id: currentExample.query_id,
          status,
          batch_id: batchIdNum,
        });
        setMetadata((prev) =>
          prev.map((m) =>
            m.query_id === currentExample.query_id ? { ...m, status } : m,
          ),
        );
        navigate("next");
      } catch (err) {
        console.error("Failed to log action", err);
      }
    },
    [currentExample, batchIdNum, navigate],
  );

  // Keyboard shortcuts
  useEffect(() => {
    if (pageStatus !== "Ready") return;
    const handler = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "ArrowRight" || e.key === "d") navigate("next");
      else if (e.key === "ArrowLeft" || e.key === "a") navigate("prev");
      else if (e.key === "Enter") logAction("done");
      else if (e.key === "s") logAction("skip");
      else if (e.key === "l" || e.key === "L") logAction("defer");
      else if (e.key === "h" || e.key === "H") {
        const next = !masksVisibleRef.current;
        setMasksVisible(next);
        trackAction(currentExample?.query_id, "toggle_masks", { visible: next });
      }
      else if ((e.key === "Delete" || e.key === "Backspace") && selectedMaskIndex != null) {
        handleRemoveMask(selectedMaskIndex);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [pageStatus, navigate, logAction, selectedMaskIndex, handleRemoveMask]);

  const total = metadata.length;
  const donePercent = total ? Math.round((progress.done / total) * 100) : 0;

  if (accessError) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center",
        minHeight: "60vh", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: "2.5rem" }}>🔒</div>
        <h4 style={{ color: "#f87171", margin: 0 }}>Access Denied</h4>
        <p style={{ color: "#94a3b8", margin: 0 }}>{accessError}</p>
        <a href="/" style={{ color: "#60a5fa", fontSize: "0.85rem" }}>← Back to batches</a>
      </div>
    );
  }

  return (
    <div className="labeling-page">
      <div className="row g-0">
        {/* ── Main image area ─────────────────────────────────── */}
        <div className="col-8 labeling-page__main px-3 py-2">
          {userId === null ? null : (
            <div className="position-relative">
              {pageStatus !== "Ready" && (
                <div
                  className="position-absolute top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center labeling-page__overlay"
                  style={{ zIndex: 10 }}
                >
                  <div className="text-center">
                    <h4 className="mb-3 text-secondary">{pageStatus}</h4>
                    <div className="spinner-border text-primary" role="status" />
                  </div>
                </div>
              )}
              <div className={pageStatus !== "Ready" ? "opacity-50" : ""}
                style={{ display: "flex", justifyContent: "center" }}>
                {/* Column: image + controls below */}
                  <div style={{ display: "flex", flexDirection: "column", width: "100%", maxWidth: 1200 }}>
                  <div>
                    <SegImageCanvas
                      currentExample={currentExample}
                      pageStatus={pageStatus}
                      selectedMaskIndex={selectedMaskIndex}
                      setSelectedMaskIndex={setSelectedMaskIndex}
                      hoveredMaskIndex={hoveredMaskIndex}
                      setHoveredMaskIndex={setHoveredMaskIndex}
                      activePageStart={maskPage * PAGE_SIZE}
                      activePageEnd={maskPage * PAGE_SIZE + PAGE_SIZE}
                      onAddMask={handleAddMask}
                      onRemoveMask={handleRemoveMask}
                  masksVisible={masksVisible}
                  maskOpacity={maskOpacity}
                />
                  </div>
                  {/* Below-image bar: image size + opacity slider */}
                  <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6, padding: "0 2px" }}>
                    {currentExample?.image_width && (
                      <span style={{ fontSize: "0.7rem", color: "#475569", whiteSpace: "nowrap" }}>
                        {currentExample.image_width} × {currentExample.image_height} px
                      </span>
                    )}
                    <span style={{ fontSize: "0.7rem", color: "#475569", whiteSpace: "nowrap", marginLeft: "auto" }}>Mask opacity</span>
                    <input
                      type="range" min={0.05} max={0.9} step={0.05}
                      value={maskOpacity}
                      onChange={e => {
                        const v = +e.target.value;
                        setMaskOpacity(v);
                        clearTimeout(opacityLogTimer.current);
                        opacityLogTimer.current = setTimeout(() => {
                          trackAction(currentExample?.query_id, "mask_opacity", { opacity: v });
                        }, 500);
                      }}
                      style={{ width: 140, accentColor: "#6366f1" }}
                    />
                    <span style={{ fontSize: "0.7rem", color: "#94a3b8", minWidth: 30, textAlign: "right" }}>
                      {Math.round(maskOpacity * 100)}%
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Control panel ────────────────────────────────────── */}
        <div className="col-4">
          <div className="control-panel">

            {/* ── Row 1: batch + query ── */}
            <header className="seg-panel-header">
              <p> <span className="seg-panel-batch">Batch {batchIdNum}</span></p>
            </header>

            <header className="seg-panel-header">
              <h5 className="seg-panel-batch">Query:  {currentExample.expression}</h5>
              
          
            </header>


            {/* ── Row 2: stats inline + progress bar ── */}
            <section className="panel-card py-2">
              <div className="d-flex align-items-center gap-2 mb-1 flex-wrap">
                <span className="stat-pill">
                  <span className="stat-label">Item</span>
                  <strong>{currentId + 1}<span className="stat-muted">/{filterData.length}</span></strong>
                </span>
                <span className="stat-pill">
                  <span className="stat-label">QID</span>
                  <strong>{currentExample?.query_id ?? "—"}</strong>
                </span>
                <span className="stat-pill">
                  <span className={`seg-status-${currentExample?.status ?? "undone"}`}>
                    {currentExample?.status ?? "undone"}
                  </span>
                </span>
                {/* Review status badge */}
                {currentExample?.review_status && (
                  <span className="stat-pill" style={{
                    color: currentExample.review_status === "accept" ? "#4ade80" : "#f87171" }}>
                    <span className="stat-label">Review</span>
                    <strong>{currentExample.review_status === "accept" ? "accepted" : "rejected"}</strong>
                  </span>
                )}
                <span className="stat-pill ms-auto">
                  <span className="stat-label">Masks</span>
                  <strong>{currentExample?.rles?.length ?? 0}</strong>
                </span>
                {/* Flag button */}
                <button
                  type="button"
                  title={currentExample?.is_flagged ? "Unflag" : "Flag as important"}
                  onClick={handleFlag}
                  disabled={!currentExample?.query_id}
                  style={{
                    background: currentExample?.is_flagged ? "rgba(251,191,36,.2)" : "transparent",
                    border: `1px solid ${currentExample?.is_flagged ? "#fbbf24" : "#334155"}`,
                    borderRadius: 6, cursor: "pointer", fontSize: "1rem", lineHeight: 1,
                    padding: "2px 6px", transition: "all .12s",
                    opacity: currentExample?.query_id ? 1 : 0.3,
                  }}
                >
                  {currentExample?.is_flagged ? "🚩" : "🏳️"}
                </button>
              </div>
              <div className="progress" style={{ height: "5px" }}>
                <div className="progress-bar bg-success" style={{ width: `${donePercent}%` }} title={`Done: ${progress.done}`} />
                <div className="progress-bar bg-warning" style={{ width: `${total ? Math.round((progress.skip / total) * 100) : 0}%` }} title={`Skip: ${progress.skip}`} />
              </div>
            </section>

            {/* ── Row 3: label filter ── */}
            <section className="panel-card py-1">
              <div style={{ fontSize: "0.6rem", color: "#64748b", textTransform: "uppercase",
                letterSpacing: ".06em", marginBottom: 2 }}>Label</div>
              <div className="d-flex align-items-center gap-1">
                {["all", "undone", "done", "skip", "defer"].map((s) => (
                  <button key={s} type="button"
                    className={`btn btn-xs ${selectedTaskStatus === s ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => { setSelectedTaskStatus(s); setCurrentId(0); }}>{s}</button>
                ))}
                <input type="number" className="form-control form-control-sm ms-auto"
                  style={{ width: 58 }} value={inputId + 1} min={1} max={filterData.length}
                  onChange={(e) => { const v = parseInt(e.target.value, 10); if (!isNaN(v)) setInputId(v - 1); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const clamped = Math.max(0, Math.min(filterData.length - 1, inputId));
                      setCurrentId(clamped);
                      saveProgressCache(batchId, selectedTaskStatus, clamped);
                    }
                  }} title="Jump to item (Enter)" />
              </div>
            </section>

            {/* ── Row 3b: review filter ── */}
            <section className="panel-card py-1">
              <div style={{ fontSize: "0.6rem", color: "#64748b", textTransform: "uppercase",
                letterSpacing: ".06em", marginBottom: 2 }}>Review</div>
              <div className="d-flex gap-1">
                {[["all","All"], ["accept","Accepted"], ["reject","Rejected"]].map(([k, l]) => (
                  <button key={k} type="button"
                    className={`btn btn-xs ${reviewFilter === k ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => { setReviewFilter(k); setCurrentId(0); }}>
                    {l}
                    <span style={{ marginLeft: 4, opacity: .65, fontSize: "0.68rem" }}>
                      {k === "all" ? metadata.length :
                       k === "accept" ? progress.accepted : progress.rejected}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* ── Row 4: nav + actions in one bar ── */}
            <section className="panel-card py-1">
              <div className="d-flex gap-1">
                <button type="button" className="btn btn-sm btn-outline-secondary"
                  onClick={() => navigate("prev")} disabled={currentId <= 0}>←</button>
                {isLabeler && <>
                  <button type="button" className="btn btn-sm btn-success flex-fill"
                    onClick={() => logAction("done")}
                    disabled={pageStatus !== "Ready" || !currentExample?.query_id}
                    title="Done (Enter)">Done ↵</button>
                  <button type="button" className="btn btn-sm btn-warning flex-fill"
                    onClick={() => logAction("skip")}
                    disabled={pageStatus !== "Ready" || !currentExample?.query_id}
                    title="Skip (S)">Skip S</button>
                  <button type="button" className="btn btn-sm flex-fill"
                    style={{ background: "rgba(192,132,252,.18)", border: "1px solid #7c3aed",
                      color: "#c084fc" }}
                    onClick={() => logAction("defer")}
                    disabled={pageStatus !== "Ready" || !currentExample?.query_id}
                    title="Defer — revisit later (L)">Later L</button>
                </>}
                <button type="button" className="btn btn-sm btn-outline-secondary"
                  onClick={() => navigate("next")} disabled={currentId >= filterData.length - 1}>→</button>
              </div>
            </section>

            {/* ── Hint ── */}
            <section className="panel-card py-1">
              <small className="text-muted d-block">
                <span style={{color:"#fbbf24"}}>Shift+drag</span> add mask &nbsp;·&nbsp;
                <span style={{color:"#f87171"}}>Alt+drag</span> remove &nbsp;·&nbsp;
                <span style={{color:"#22d3ee"}}>Hold P</span> + click point &nbsp;·&nbsp;
                <span style={{color:"#f87171"}}>Del</span> delete selected
              </small>
            </section>

            {/* ── Discussion thread ── */}
            <SegDiscussion queryId={currentExample?.query_id} />

            {/* ── Mask list (takes all remaining space) ── */}
            <SegMaskList
              predRles={currentExample?.rles ?? []}
              selectedMaskIndex={selectedMaskIndex}
              onSelectMask={setSelectedMaskIndex}
              hoveredMaskIndex={hoveredMaskIndex}
              onHoverMask={setHoveredMaskIndex}
              onRemoveMask={handleRemoveMask}
              onRemoveAll={handleRemoveAll}
              page={maskPage}
              onPageChange={setMaskPage}
              masksVisible={masksVisible}
              onToggleMasks={() => {
                const next = !masksVisibleRef.current;
                setMasksVisible(next);
                trackAction(currentExample?.query_id, "toggle_masks", { visible: next });
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
