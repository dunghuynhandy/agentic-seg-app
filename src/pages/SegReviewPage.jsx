import React, { useEffect, useState, useCallback, useRef } from "react";
import { useParams } from "react-router-dom";
import api from "../api";
import SegImageCanvas from "../components/SegImageCanvas";
import SegMaskList, { PAGE_SIZE } from "../components/SegMaskList";
import SegDiscussion from "../components/SegDiscussion";
import { saveProgressCache, loadProgressCache } from "../utils/cacheUtils";
import "./Labeling.css";
import "./SegLabelingPage.css";

const STATUS_COLORS = {
  done:   "#4ade80",
  skip:   "#fbbf24",
  undone: "#94a3b8",
  accept: "#4ade80",
  reject: "#f87171",
};

export default function SegReviewPage() {
  const { batch_id: batchId } = useParams();

  // ── State ────────────────────────────────────────────────────────────────
  const [metadata, setMetadata]       = useState([]);
  const [userId, setUserId]           = useState(null);
  const [batchIdNum, setBatchIdNum]   = useState(null);
  const [pageStatus, setPageStatus]   = useState("Beginning");
  const [currentId, setCurrentId]     = useState(0);
  const [labelFilter, setLabelFilter]   = useState("all"); // all|done|skip|left
  const [reviewFilter, setReviewFilter] = useState("left"); // all|accept|reject|left
  const [inputId, setInputId]         = useState(0);
  const [selectedMaskIndex, setSelectedMaskIndex] = useState(null);
  const [hoveredMaskIndex, setHoveredMaskIndex]   = useState(null);
  const [maskPage, setMaskPage]       = useState(0);
  const [saving, setSaving]           = useState(false);
  const [masksVisible, setMasksVisible] = useState(true);

  const fetchBatchRef   = useRef(null);
  const currentBatchRef = useRef(null);

  // ── Fetch metadata ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!batchId) return;
    if (fetchBatchRef.current === batchId) return;
    fetchBatchRef.current = batchId;
    currentBatchRef.current = batchId;
    setPageStatus("Loading Metadata");
    api.get(`/seg_labeling/get_metadata/${batchId}`)
      .then(res => {
        if (currentBatchRef.current !== batchId) return;
        setMetadata(res.data.metadata || []);
        setUserId(res.data.user);
        setBatchIdNum(res.data.batch);
        const cached = loadProgressCache(batchId, "all");
        setCurrentId(cached.currentId ?? 0);
        setInputId(cached.currentId ?? 0);
      })
      .catch(err => console.error("Failed to load metadata:", err))
      .finally(() => {
        if (currentBatchRef.current === batchId) {
          fetchBatchRef.current = null;
          setPageStatus("Ready");
        }
      });
  }, [batchId]);

  // ── Derived values (MUST be before callbacks that depend on them) ────────
  const filterData = metadata.filter(item => {
    const labelOk =
      labelFilter  === "all"  ? true :
      labelFilter  === "done"  ? item.status === "done"  :
      labelFilter  === "skip"  ? item.status === "skip"  :
      labelFilter  === "defer" ? item.status === "defer" :
      labelFilter  === "left"  ? item.status === "undone" : true;
    const reviewOk =
      reviewFilter === "all"    ? true :
      reviewFilter === "accept" ? item.review_status === "accept" :
      reviewFilter === "reject" ? item.review_status === "reject" :
      reviewFilter === "left"   ? item.review_status == null : true;
    return labelOk && reviewOk;
  });

  const currentExample = filterData[currentId] || {};

  const progress = {
    done:     metadata.filter(m => m.status === "done").length,
    skip:     metadata.filter(m => m.status === "skip").length,
    undone:   metadata.filter(m => m.status === "undone").length,
    accept:   metadata.filter(m => m.review_status === "accept").length,
    reject:   metadata.filter(m => m.review_status === "reject").length,
    reviewed: metadata.filter(m => m.review_status != null).length,
  };

  // ── Reset on item change ─────────────────────────────────────────────────
  useEffect(() => {
    setSelectedMaskIndex(null);
    setHoveredMaskIndex(null);
    setMaskPage(0);
  }, [currentExample?.query_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Flag toggle ──────────────────────────────────────────────────────────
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
    } catch (err) { console.error("Flag failed:", err); }
  }, [currentExample]);

  // ── Navigation ───────────────────────────────────────────────────────────
  const navigate = useCallback((dir) => {
    setCurrentId(prev => {
      const next = dir === "next"
        ? Math.min(prev + 1, filterData.length - 1)
        : Math.max(prev - 1, 0);
      saveProgressCache(batchId, "review", next);
      return next;
    });
  }, [filterData.length, batchId]);

  // ── Random unreviewed ────────────────────────────────────────────────────
  const goRandom = useCallback(() => {
    const pool = metadata.filter(m => m.review_status == null);
    if (!pool.length) return;
    const target = pool[Math.floor(Math.random() * pool.length)];
    // Show in full list
    setLabelFilter("all");
    setReviewFilter("all");
    // find index after filter resets (metadata order, both filters off)
    const allIdx = metadata.findIndex(m => m.query_id === target.query_id);
    if (allIdx >= 0) setCurrentId(allIdx);
  }, [metadata]);

  // ── Submit review ────────────────────────────────────────────────────────
  const submitReview = useCallback(async (status) => {
    if (!currentExample?.query_id) return;
    setSaving(true);
    try {
      await api.post("/seg_labeling/submit_review", {
        query_id: currentExample.query_id,
        status,
        comment: "",
      });
      setMetadata(prev => prev.map(m =>
        m.query_id === currentExample.query_id
          ? { ...m, review_status: status, review_comment: "" }
          : m
      ));
      navigate("next");
    } catch (err) {
      console.error("Failed to submit review:", err);
    } finally {
      setSaving(false);
    }
  }, [currentExample, navigate]);

  // ── Mask remove / add (same as labeling) ─────────────────────────────────
  const handleRemoveMask = useCallback(async (maskIdx) => {
    const qid = currentExample?.query_id;
    if (qid == null) return;
    const maskIndex = (currentExample.rles ?? [])[maskIdx]?.mask_index ?? maskIdx;

    setMetadata(prev => prev.map(item => {
      if (item.query_id !== qid) return item;
      return { ...item, rles: item.rles.filter((_, i) => i !== maskIdx) };
    }));
    setSelectedMaskIndex(prev => prev === maskIdx ? null : prev != null && prev > maskIdx ? prev - 1 : prev);
    setHoveredMaskIndex(prev  => prev === maskIdx ? null : prev != null && prev > maskIdx ? prev - 1 : prev);
    try {
      await api.delete("/seg_labeling/delete_mask", { data: { query_id: qid, mask_index: maskIndex } });
    } catch (err) { console.error("Failed to delete mask:", err); }
  }, [currentExample]);

  const handleAddMask = useCallback((maskItem) => {
    const qid = currentExample?.query_id;
    if (qid == null) return;
    setMetadata(prev => prev.map(item =>
      item.query_id !== qid ? item : { ...item, rles: [...(item.rles ?? []), maskItem] }
    ));
  }, [currentExample?.query_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Keyboard shortcuts ───────────────────────────────────────────────────
  useEffect(() => {
    if (pageStatus !== "Ready") return;
    const handler = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "ArrowRight" || e.key === "d") navigate("next");
      else if (e.key === "ArrowLeft" || e.key === "a") navigate("prev");
      else if (e.key === "h" || e.key === "H") setMasksVisible(v => !v);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [pageStatus, navigate]);

  const total       = metadata.length;
  const reviewedPct = total ? Math.round((progress.reviewed / total) * 100) : 0;

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="labeling-page">
      <div className="row g-0">
        {/* Image area */}
        <div className="col-8 labeling-page__main px-3 py-2">
          {userId === null ? null : (
            <div className="position-relative">
              {pageStatus !== "Ready" && (
                <div className="position-absolute top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center labeling-page__overlay"
                  style={{ zIndex: 10 }}>
                  <div className="text-center">
                    <h4 className="mb-3 text-secondary">{pageStatus}</h4>
                    <div className="spinner-border text-primary" role="status" />
                  </div>
                </div>
              )}
              <div className={pageStatus !== "Ready" ? "opacity-50" : ""}>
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
                />
              </div>
            </div>
          )}
        </div>

        {/* Control panel */}
        <div className="col-4">
          <div className="control-panel">

            <header className="seg-panel-header">
              <span className="seg-panel-batch">Batch {batchIdNum} · Review</span>
              {currentExample?.expression && (
                <span className="seg-panel-query" title={currentExample.expression}>
                  {currentExample.expression}
                </span>
              )}
            </header>

            {/* Stats */}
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
                <span className="stat-pill" style={{ color: STATUS_COLORS[currentExample?.status ?? "undone"] }}>
                  <span className="stat-label">Label</span>
                  <strong>{currentExample?.status ?? "undone"}</strong>
                </span>
                {currentExample?.review_status && (
                  <span className="stat-pill" style={{ color: STATUS_COLORS[currentExample.review_status] }}>
                    <span className="stat-label">Review</span>
                    <strong>{currentExample.review_status}</strong>
                  </span>
                )}
                <span className="stat-pill ms-auto">
                  <span className="stat-label">Masks</span>
                  <strong>{currentExample?.rles?.length ?? 0}</strong>
                </span>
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
              <div className="progress" style={{ height: 5 }}>
                <div className="progress-bar bg-success"
                  style={{ width: `${total ? Math.round((progress.accept / total) * 100) : 0}%` }} />
                <div className="progress-bar bg-danger"
                  style={{ width: `${total ? Math.round((progress.reject / total) * 100) : 0}%` }} />
              </div>
              <div className="d-flex justify-content-between mt-1" style={{ fontSize: "0.68rem", color: "#64748b" }}>
                <span>✓ {progress.accept} · ✗ {progress.reject} · ? {total - progress.reviewed}</span>
                <span>{reviewedPct}% reviewed</span>
              </div>
            </section>

            {/* Filter: labeling status */}
            <section className="panel-card py-1">
              <div style={{ fontSize: "0.63rem", color: "#64748b", textTransform: "uppercase",
                letterSpacing: ".06em", marginBottom: 3 }}>Label</div>
              <div className="d-flex gap-1 flex-wrap">
                {[["all","All"],["done","Done"],["skip","Skip"],["defer","Defer"],["left","Left"]].map(([k,l]) => (
                  <button key={k} type="button"
                    className={`btn btn-xs ${labelFilter === k ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => { setLabelFilter(k); setCurrentId(0); }}>{l}</button>
                ))}
              </div>
            </section>

            {/* Filter: review status */}
            <section className="panel-card py-1">
              <div style={{ fontSize: "0.63rem", color: "#64748b", textTransform: "uppercase",
                letterSpacing: ".06em", marginBottom: 3 }}>Review</div>
              <div className="d-flex align-items-center gap-1 flex-wrap">
                {[["all","All"],["accept","Accepted"],["reject","Rejected"],["left","Left"]].map(([k,l]) => (
                  <button key={k} type="button"
                    className={`btn btn-xs ${reviewFilter === k ? "btn-primary" : "btn-outline-secondary"}`}
                    onClick={() => { setReviewFilter(k); setCurrentId(0); }}>{l}</button>
                ))}
                <input type="number" className="form-control form-control-sm ms-auto"
                  style={{ width: 58 }} value={inputId + 1} min={1} max={filterData.length}
                  onChange={e => { const v = parseInt(e.target.value, 10); if (!isNaN(v)) setInputId(v - 1); }}
                  onKeyDown={e => {
                    if (e.key === "Enter")
                      setCurrentId(Math.max(0, Math.min(filterData.length - 1, inputId)));
                  }} />
              </div>
            </section>

            {/* Navigation */}
            <section className="panel-card py-1">
              <div className="d-flex gap-1">
                <button type="button" className="btn btn-sm btn-outline-secondary"
                  onClick={() => navigate("prev")} disabled={currentId <= 0}>←</button>
                <button type="button" className="btn btn-sm btn-outline-secondary flex-fill"
                  onClick={() => navigate("next")} disabled={currentId >= filterData.length - 1}>Next →</button>
              </div>
            </section>

            {/* Discussion — above accept/reject */}
            <SegDiscussion queryId={currentExample?.query_id} />

            {/* Accept / Reject / Random */}
            <section className="panel-card py-2">
              <div className="d-flex gap-1">
                <button type="button" className="btn btn-success flex-fill"
                  disabled={saving || pageStatus !== "Ready" || !currentExample?.query_id}
                  onClick={() => submitReview("accept")}>✓ Accept</button>
                <button type="button" className="btn btn-danger flex-fill"
                  disabled={saving || pageStatus !== "Ready" || !currentExample?.query_id}
                  onClick={() => submitReview("reject")}>✗ Reject</button>
                <button type="button"
                  title="Jump to a random unreviewed example"
                  style={{ background: "rgba(168,85,247,.18)", border: "1px solid rgba(168,85,247,.4)",
                    color: "#c084fc", borderRadius: 6, padding: "4px 10px", cursor: "pointer",
                    fontSize: "0.8rem", fontWeight: 700, flexShrink: 0 }}
                  disabled={pageStatus !== "Ready"}
                  onClick={goRandom}>🎲</button>
              </div>
            </section>

            {/* Mask list */}
            <SegMaskList
              predRles={currentExample?.rles ?? []}
              selectedMaskIndex={selectedMaskIndex}
              onSelectMask={setSelectedMaskIndex}
              hoveredMaskIndex={hoveredMaskIndex}
              onHoverMask={setHoveredMaskIndex}
              onRemoveMask={handleRemoveMask}
              page={maskPage}
              onPageChange={setMaskPage}
              masksVisible={masksVisible}
              onToggleMasks={() => setMasksVisible(v => !v)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
