import React, { useState, useEffect, useRef, useCallback } from "react";
import api from "../api";

// ── COCO RLE decoder (same as SegImageCanvas) ─────────────────────────────────
function decodeCOCOString(countsStr) {
  const cnts = [];
  let p = 0;
  while (p < countsStr.length) {
    let x = 0, k = 0, more = true;
    while (more) {
      const c = countsStr.charCodeAt(p++) - 48;
      x |= (c & 0x1f) << (5 * k++);
      more = (c & 0x20) !== 0;
      if (!more && (c & 0x10)) x |= -1 << (5 * k);
    }
    if (cnts.length > 2) x += cnts[cnts.length - 2];
    cnts.push(x);
  }
  return cnts;
}

function decodeMask(rle, maskIndex) {
  const [H, W] = rle.size;
  if (!H || !W) return null;
  const counts = typeof rle.counts === "string"
    ? decodeCOCOString(rle.counts)
    : Array.isArray(rle.counts) ? rle.counts : null;
  if (!counts) return null;
  const colMajor = new Uint8Array(H * W);
  let pos = 0, fg = 0;
  for (const run of counts) {
    const end = Math.min(pos + run, colMajor.length);
    if (fg) colMajor.fill(1, pos, end);
    pos = end; fg ^= 1;
  }
  return { colMajor, H, W, maskIndex };
}

const PALETTE = [
  [255,82,82],[82,255,107],[82,166,255],[255,200,82],[200,82,255],
  [82,255,220],[255,140,82],[140,255,82],[82,220,255],[255,82,200],
  [255,255,82],[82,82,255],
];

const GCS_BASE = "https://storage.googleapis.com/falcon-vlm-labeling-data/version_2/";

// ── Action config ─────────────────────────────────────────────────────────────
const ACTION_META = {
  session_start:    { icon: "🖼️", label: "Image + original masks", color: "#64748b" },
  predict_by_box:   { icon: "⬜", label: "Drew box",               color: "#facc15" },
  predict_by_point: { icon: "📍", label: "Placed points",          color: "#22d3ee" },
  mask_added:       { icon: "✚",  label: "Mask added",             color: "#4ade80" },
  remove_by_box:    { icon: "🟥", label: "Removed masks (box)",    color: "#f87171" },
  select_mask:      { icon: "👆", label: "Selected mask",           color: "#a78bfa" },
  delete_mask:      { icon: "🗑",  label: "Deleted mask",            color: "#f87171" },
  delete_all_masks: { icon: "🗑",  label: "Deleted all masks",       color: "#f87171" },
  toggle_masks:     { icon: "👁",  label: "Toggle masks",            color: "#94a3b8" },
  mask_opacity:     { icon: "🎚️", label: "Mask opacity",            color: "#94a3b8" },
  zoom:             { icon: "🔍", label: "Zoom",                    color: "#94a3b8" },
  navigate:         { icon: "➡️",  label: "Navigate",               color: "#64748b" },
  label:            { icon: "✅", label: "Labeled",                 color: "#4ade80" },
  flag:             { icon: "🚩", label: "Flagged",                 color: "#fbbf24" },
};

function actionColor(type) { return ACTION_META[type]?.color ?? "#94a3b8"; }
function actionIcon(type)  { return ACTION_META[type]?.icon  ?? "•"; }

// ── Describe an action in human-readable text ─────────────────────────────────
function describeAction(action) {
  const d = action.action_data ?? {};
  switch (action.action_type) {
    case "predict_by_box":
      return `Drew box (${d.box?.x1},${d.box?.y1}) → (${d.box?.x2},${d.box?.y2})`;
    case "predict_by_point": {
      const pts = d.points ?? [];
      const fg = pts.filter(p => p.label === 1).length;
      const bg = pts.filter(p => p.label === 0).length;
      return `Placed ${pts.length} point${pts.length !== 1 ? "s" : ""}${bg ? ` (${fg} fg, ${bg} bg)` : ""}`;
    }
    case "session_start":
      return `Image loaded · ${d.masks?.length ?? 0} existing mask${(d.masks?.length ?? 0) !== 1 ? "s" : ""}`;
    case "mask_added":
      return `Mask #${d.mask_index ?? "?"} added`;
    case "remove_by_box": {
      const n = d.removed_masks?.length ?? d.removed_mask_indexes?.length ?? "?";
      return `Removed ${n} mask${n !== 1 ? "s" : ""} in box`;
    }
    case "select_mask":  return `Selected mask #${d.mask_index ?? "?"}`;
    case "delete_mask":  return `Deleted mask #${d.mask_index ?? "?"}`;
    case "delete_all_masks": return `Deleted all ${d.count ?? ""} masks`;
    case "zoom":
      if (d.action === "reset") return "Reset zoom";
      return `Zoomed ${d.action} → ×${d.level}`;
    case "toggle_masks":  return d.visible ? "Showed masks" : "Hid masks";
    case "mask_opacity":  return `Mask opacity → ${Math.round((d.opacity ?? 0.3) * 100)}%`;
    case "navigate":  return `Navigated ${d.direction}`;
    case "label":     return `Labeled as "${d.status}"`;
    case "flag":      return d.flagged ? "Flagged as important" : "Unflagged";
    default:          return action.action_type;
  }
}

// ── Canvas overlay renderer ───────────────────────────────────────────────────
function ActionOverlay({ action, decodedMasks, imgNaturalSize, imgRect, maskOpacity = 0.3 }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgNaturalSize || !imgRect) return;
    canvas.width  = imgRect.w;
    canvas.height = imgRect.h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, imgRect.w, imgRect.h);

    const scaleX = imgRect.w / imgNaturalSize.w;
    const scaleY = imgRect.h / imgNaturalSize.h;

    // ── 1. Render all masks (dim background) ────────────────────────────────
    const activeMaskIndex = action?.action_data?.mask_index ?? null;
    const actionType = action?.action_type ?? "";

    decodedMasks.forEach(({ colMajor, H, W, maskIndex }) => {
      // Only highlight the single mask relevant to the current action.
      // predict_by_box / predict_by_point don't highlight all masks —
      // that caused a brightness flash when stepping to mask_added.
      const isActive =
        (actionType === "select_mask"  && maskIndex === activeMaskIndex) ||
        (actionType === "delete_mask"  && maskIndex === activeMaskIndex) ||
        (actionType === "mask_added"   && maskIndex === activeMaskIndex);

      const [r, g, b] = PALETTE[maskIndex % PALETTE.length];
      const alpha = isActive ? Math.min(255, Math.round(maskOpacity * 255) + 90) : Math.round(maskOpacity * 255);

      const off = document.createElement("canvas");
      off.width = W; off.height = H;
      const offCtx = off.getContext("2d");
      const imgData = offCtx.createImageData(W, H);
      const px = imgData.data;
      for (let col = 0; col < W; col++) {
        const base = col * H;
        for (let row = 0; row < H; row++) {
          if (!colMajor[base + row]) continue;
          const i = (row * W + col) * 4;
          px[i] = r; px[i+1] = g; px[i+2] = b; px[i+3] = alpha;
        }
      }
      offCtx.putImageData(imgData, 0, 0);
      ctx.drawImage(off, 0, 0, W, H, 0, 0, imgRect.w, imgRect.h);

      // Red X border for delete_mask
      if (actionType === "delete_mask" && maskIndex === activeMaskIndex) {
        offCtx.clearRect(0, 0, W, H);
        for (let col = 0; col < W; col++) {
          const base = col * H;
          for (let row = 0; row < H; row++) {
            if (!colMajor[base + row]) continue;
            const i = (row * W + col) * 4;
            px[i] = 248; px[i+1] = 113; px[i+2] = 113; px[i+3] = 160;
          }
        }
        offCtx.putImageData(imgData, 0, 0);
        ctx.drawImage(off, 0, 0, W, H, 0, 0, imgRect.w, imgRect.h);
      }
    });

    if (!action) return;
    const d = action.action_data ?? {};

    // ── 2. Box annotation ────────────────────────────────────────────────────
    if ((actionType === "predict_by_box" || actionType === "remove_by_box") && d.box) {
      const { x1, y1, x2, y2 } = d.box;
      const rx = x1 * scaleX, ry = y1 * scaleY;
      const rw = (x2 - x1) * scaleX, rh = (y2 - y1) * scaleY;
      const isRemove = actionType === "remove_by_box";
      ctx.setLineDash([8, 4]);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isRemove ? "#f87171" : "#facc15";
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = isRemove ? "rgba(248,113,113,0.08)" : "rgba(250,204,21,0.08)";
      ctx.fillRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
    }

    // ── 3. Point annotations ─────────────────────────────────────────────────
    if (actionType === "predict_by_point" && d.points?.length) {
      ctx.setLineDash([]);
      d.points.forEach(({ x, y, label }) => {
        const px = x * scaleX, py = y * scaleY;
        const color = label === 1 ? "#4ade80" : "#f87171";
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.9;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.font = "bold 11px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label === 1 ? "+" : "−", px, py);
      });
    }
  }, [action, decodedMasks, imgNaturalSize, imgRect, maskOpacity]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: "absolute", left: 0, top: 0, pointerEvents: "none",
        width: imgRect?.w ?? 0, height: imgRect?.h ?? 0,
      }}
    />
  );
}

// ── Time formatting ───────────────────────────────────────────────────────────
function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function elapsed(actions, idx) {
  if (idx <= 0 || !actions[0]?.created_at) return "";
  const t0 = new Date(actions[0].created_at).getTime();
  const t  = new Date(actions[idx].created_at).getTime();
  const s  = Math.round((t - t0) / 1000);
  if (s < 60) return `+${s}s`;
  return `+${Math.floor(s / 60)}m${s % 60}s`;
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function SegActionReplay() {
  const [queryIdInput, setQueryIdInput] = useState("");
  const [queryId,      setQueryId]      = useState(null);
  const [actions,      setActions]      = useState([]);
  const [meta,         setMeta]         = useState(null);
  const [loading,      setLoading]      = useState(false);
  const [error,        setError]        = useState(null);

  const [masks,        setMasks]         = useState([]);   // raw from API
  const [decodedMasks, setDecodedMasks] = useState([]);   // all decoded (lookup)
  // masksByIndex: { byActionId: Map<action_id, decoded>, byIdx: Map<mask_index, decoded> }
  const [masksByIndex, setMasksByIndex] = useState({ byActionId: new Map(), byIdx: new Map() });

  const [step,         setStep]         = useState(0);
  const [playing,      setPlaying]      = useState(false);
  const [speedMult,    setSpeedMult]    = useState(1);    // 1x / 2x / 4x / 8x
  const [realTime,     setRealTime]     = useState(false); // real-time vs uniform

  const imgRef    = useRef(null);
  const [imgNaturalSize, setImgNaturalSize] = useState(null);
  const [imgRect,        setImgRect]        = useState(null);

  // ── Fetch ─────────────────────────────────────────────────────────────────
  const loadReplay = useCallback(async (qid) => {
    if (!qid) return;
    setLoading(true);
    setError(null);
    setActions([]);
    setMeta(null);
    setMasks([]);
    setDecodedMasks([]);
    setMasksByIndex({ byActionId: new Map(), byIdx: new Map() });
    setStep(0);
    setPlaying(false);
    setImgNaturalSize(null);
    setImgRect(null);
    try {
      const [logRes, metaRes, masksRes] = await Promise.all([
        api.get(`/seg_labeling/action_log/${qid}`),
        api.get(`/seg_labeling/sup/query_log/${qid}`),
        api.get(`/seg_labeling/masks/${qid}`),
      ]);
      setActions(logRes.data.actions ?? []);
      setMeta(metaRes.data.meta ?? null);
      const rawMasks = masksRes.data.masks ?? [];
      setMasks(rawMasks);
      const decoded = rawMasks.map(m => decodeMask(m.rle, m.mask_index)).filter(Boolean);
      setDecodedMasks(decoded);
      const logActions = logRes.data.actions ?? [];

      // Build action-id → decoded from every event that carries an rle.
      // Covers: mask_added, delete_mask, remove_by_box (removed_masks), delete_all_masks (masks),
      //         and session_start (masks) — all now store rle for replay.
      const byActionId = new Map();
      const addMaskToLookup = (actionId, mask_index, rle) => {
        if (mask_index == null || !rle) return;
        const dm = decodeMask(rle, mask_index);
        if (dm) {
          // Key: "actionId:mask_index" to allow multiple masks per action (delete_all, session_start)
          byActionId.set(`${actionId}:${mask_index}`, dm);
        }
      };
      for (const a of logActions) {
        const d = a.action_data ?? {};
        if (a.action_type === "mask_added") {
          addMaskToLookup(a.id, d.mask_index, d.rle);
        } else if (a.action_type === "delete_mask") {
          addMaskToLookup(a.id, d.mask_index, d.rle);
        } else if (a.action_type === "remove_by_box") {
          // New format: removed_masks [{mask_index, rle}]; old format: removed_mask_indexes (no rle)
          (d.removed_masks ?? []).forEach(m => addMaskToLookup(a.id, m.mask_index, m.rle));
        } else if (a.action_type === "delete_all_masks" || a.action_type === "session_start") {
          (d.masks ?? []).forEach(m => addMaskToLookup(a.id, m.mask_index, m.rle));
        }
      }
      // Fallback for old-style logs (no rle stored): current DB masks by mask_index
      const byIdx = new Map(decoded.map(d => [d.maskIndex, d]));
      setMasksByIndex({ byActionId, byIdx });
    } catch (e) {
      setError(e?.response?.data?.detail ?? e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // ── Build displaySteps ────────────────────────────────────────────────────
  // Each entry: { action, realIdx, applyDeletion, isAfter }
  // Deletion actions get TWO entries: before (masks visible) + after (masks gone).
  // session_start is hidden from the timeline (it's a synthetic snapshot, not a user action).
  // step is now a displaySteps index (0 → displaySteps.length-1).
  const DELETION_TYPES = new Set(["delete_mask", "remove_by_box", "delete_all_masks"]);
  const displaySteps = (() => {
    const result = [];
    let seenSessionStart = false;
    for (let realIdx = 0; realIdx < actions.length; realIdx++) {
      const a = actions[realIdx];
      // Only show the first session_start; skip subsequent ones (user navigated back)
      if (a.action_type === "session_start") {
        if (seenSessionStart) continue;
        seenSessionStart = true;
      }
      // Skip auto zoom-resets that follow a session_start (navigation artifact from old logs)
      if (a.action_type === "zoom" && a.action_data?.action === "reset") {
        const prev = result[result.length - 1];
        if (!prev || prev.action.action_type === "session_start") continue;
      }
      if (DELETION_TYPES.has(a.action_type)) {
        result.push({ action: a, realIdx, applyDeletion: false, isAfter: false });
        result.push({ action: a, realIdx, applyDeletion: true,  isAfter: true  });
      } else {
        result.push({ action: a, realIdx, applyDeletion: true, isAfter: false });
      }
    }
    return result;
  })();

  // ── Playback (step = display index) ───────────────────────────────────────
  // Uniform mode: fixed 800ms / speedMult between every step.
  // Real-time mode: delay = actual timestamp gap / speedMult (min 100ms, max 10s).
  const BASE_UNIFORM_MS = 800;

  useEffect(() => {
    if (!playing || !displaySteps.length) return;
    let cancelled = false;

    const scheduleNext = (fromStep) => {
      if (cancelled) return;
      const nextStep = fromStep + 1;
      if (nextStep >= displaySteps.length) { setPlaying(false); return; }

      let delay = BASE_UNIFORM_MS / speedMult;

      if (realTime) {
        // Compute gap between the real actions at fromStep and nextStep
        const tsA = displaySteps[fromStep]?.action?.created_at;
        const tsB = displaySteps[nextStep]?.action?.created_at;
        if (tsA && tsB) {
          const gap = new Date(tsB).getTime() - new Date(tsA).getTime();
          delay = Math.min(Math.max(gap / speedMult, 100), 10000);
        }
        // isAfter synthetic steps get a fixed short delay
        if (displaySteps[fromStep]?.isAfter || displaySteps[nextStep]?.isAfter) {
          delay = 400 / speedMult;
        }
      }

      const id = setTimeout(() => {
        if (cancelled) return;
        setStep(nextStep);
        scheduleNext(nextStep);
      }, delay);

      return () => clearTimeout(id);
    };

    const cleanup = scheduleNext(step);
    return () => { cancelled = true; cleanup?.(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, step, displaySteps, speedMult, realTime]);

  // ── Image layout ──────────────────────────────────────────────────────────
  const onImgLoad = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    setImgNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
    setImgRect({ w: img.offsetWidth, h: img.offsetHeight });
  }, []);

  useEffect(() => {
    if (!imgRef.current) return;
    const ro = new ResizeObserver(() => {
      const img = imgRef.current;
      if (img) setImgRect({ w: img.offsetWidth, h: img.offsetHeight });
    });
    ro.observe(imgRef.current);
    return () => ro.disconnect();
  }, [meta]);

  const curDS      = displaySteps[step] ?? { action: null, realIdx: 0, applyDeletion: true, isAfter: false };
  const currentAction = curDS.action;
  const imageName  = meta?.image_name;

  // ── Compute masks visibility + opacity at current step ────────────────────
  const { masksVisibleAtStep, maskOpacityAtStep } = (() => {
    let visible = true;
    let opacity = 0.3;
    for (let i = 0; i <= curDS.realIdx; i++) {
      const a = actions[i];
      if (a?.action_type === "toggle_masks") visible = a.action_data?.visible ?? !visible;
      if (a?.action_type === "mask_opacity" && a.action_data?.opacity != null) opacity = a.action_data.opacity;
    }
    return { masksVisibleAtStep: visible, maskOpacityAtStep: opacity };
  })();

  // ── Reconstruct which masks existed at the current display step ───────────
  const visibleMasks = (() => {
    const { byActionId, byIdx } = masksByIndex;

    // Helper: get decoded mask from a specific action event + mask_index
    const lookup = (actionId, mask_index) =>
      byActionId.get(`${actionId}:${mask_index}`) ?? byIdx.get(mask_index);

    // Check if we have enough data for step-by-step reconstruction
    const hasSessionStart = actions.some(a => a.action_type === "session_start");
    const hasMaskAdded    = actions.some(a => a.action_type === "mask_added" && a.action_data?.rle);
    if (!hasSessionStart && !hasMaskAdded) {
      return decodedMasks; // old logs: show all DB masks as static context
    }

    const { realIdx: curRealIdx, applyDeletion } = curDS;
    // presentByIdx: mask_index → decoded — tracks state at each step.
    // session_start seeds the initial state; then deltas are applied.
    const presentByIdx = new Map();

    for (let i = 0; i <= curRealIdx; i++) {
      const a = actions[i];
      if (!a) continue;
      const d = a.action_data ?? {};
      const isCurrent = i === curRealIdx;

      if (a.action_type === "session_start") {
        // Seed initial state — masks that existed when user opened this query
        presentByIdx.clear();
        (d.masks ?? []).forEach(m => {
          const dm = lookup(a.id, m.mask_index);
          if (dm) presentByIdx.set(m.mask_index, dm);
        });
      } else if (a.action_type === "mask_added" && d.mask_index != null) {
        const dm = lookup(a.id, d.mask_index);
        if (dm) presentByIdx.set(d.mask_index, dm);
      } else if (DELETION_TYPES.has(a.action_type)) {
        if (!isCurrent || applyDeletion) {
          if (a.action_type === "delete_mask" && d.mask_index != null) {
            presentByIdx.delete(d.mask_index);
          } else if (a.action_type === "remove_by_box") {
            // New format: removed_masks; old format: removed_mask_indexes (no rle)
            const toRemove = (d.removed_masks ?? d.removed_mask_indexes?.map(idx => ({ mask_index: idx })) ?? []);
            toRemove.forEach(m => presentByIdx.delete(m.mask_index));
          } else if (a.action_type === "delete_all_masks") {
            presentByIdx.clear();
          }
        }
      }
    }
    return [...presentByIdx.values()];
  })();

  // ── Zoom state from last zoom action at or before current realIdx ─────────
  const imgWrapperRef = useRef(null);
  const zoomStyle = (() => {
    for (let i = curDS.realIdx; i >= 0; i--) {
      if (actions[i]?.action_type === "zoom") {
        const d = actions[i].action_data ?? {};
        if (d.pan_x_pct != null) {
          const w = imgWrapperRef.current?.offsetWidth ?? 600;
          const panX = d.pan_x_pct * w;
          const panY = d.pan_y_pct * w;
          return {
            transform: `translate(${panX.toFixed(1)}px, ${panY.toFixed(1)}px) scale(${d.level})`,
            transformOrigin: "0 0",
          };
        }
        return { transform: `scale(${d.level ?? 1})`, transformOrigin: "50% 50%" };
      }
    }
    return { transform: "none", transformOrigin: "0 0" };
  })();

  return (
    <div style={{ minHeight: "100vh", background: "#0a0f1e", color: "#f1f5f9", padding: "24px 32px" }}>

      {/* ── Header + search ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 24, flexWrap: "wrap" }}>
        <h4 style={{ margin: 0, color: "#22d3ee", fontWeight: 800, letterSpacing: "-.01em" }}>
          Action Replay
        </h4>
        <div style={{ display: "flex", gap: 8, flex: 1, maxWidth: 360 }}>
          <input
            type="number"
            placeholder="Enter Query ID…"
            value={queryIdInput}
            onChange={e => setQueryIdInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { setQueryId(+queryIdInput); loadReplay(+queryIdInput); } }}
            style={{
              flex: 1, background: "#0f172a", border: "1px solid #1e293b", borderRadius: 8,
              color: "#f1f5f9", padding: "6px 12px", fontSize: "0.9rem", outline: "none",
            }}
          />
          <button
            onClick={() => { setQueryId(+queryIdInput); loadReplay(+queryIdInput); }}
            style={{
              background: "#22d3ee", border: "none", borderRadius: 8, color: "#0f172a",
              fontWeight: 700, padding: "6px 18px", cursor: "pointer",
            }}
          >Load</button>
        </div>
        {meta && (
          <div style={{ color: "#94a3b8", fontSize: "0.82rem" }}>
            QID <strong style={{ color: "#f1f5f9" }}>{meta.query_id}</strong>
            &nbsp;·&nbsp;Batch <strong style={{ color: "#f1f5f9" }}>{meta.batch}</strong>
            &nbsp;·&nbsp;<em style={{ color: "#c084fc" }}>{meta.expression}</em>
          </div>
        )}
      </div>

      {loading && (
        <div style={{ textAlign: "center", padding: 60, color: "#64748b" }}>Loading…</div>
      )}
      {error && (
        <div style={{ color: "#f87171", padding: 16, background: "rgba(248,113,113,.1)",
          borderRadius: 8, marginBottom: 16 }}>{error}</div>
      )}

      {!loading && actions.length > 0 && (
        <div style={{ display: "flex", gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>

          {/* ── Left: image + controls ── */}
          <div style={{ flex: "1 1 480px", minWidth: 320, display: "flex", justifyContent: "center", alignItems: "flex-start" }}>
            <div style={{ display: "flex", flexDirection: "column", width: "100%", maxWidth: 1200 }}>
            {/* Image card */}
            <div style={{ position: "relative", display: "inline-block", width: "100%",
              borderRadius: 10, border: "1px solid #1e293b",
              boxShadow: "0 4px 24px rgba(0,0,0,.5)" }}>
              {imageName && (
                <>
                  {/* Zoom wrapper — image + overlay scale together, same as labeling canvas */}
                  <div
                    ref={imgWrapperRef}
                    style={{
                      position: "relative", overflow: "hidden",
                      transform:       zoomStyle.transform,
                      transformOrigin: zoomStyle.transformOrigin,
                      transition: "transform .4s ease",
                    }}
                  >
                    <img
                      ref={imgRef}
                      src={`${GCS_BASE}${imageName}`}
                      alt={imageName}
                      onLoad={onImgLoad}
                      style={{ width: "100%", display: "block" }}
                    />
                    {imgNaturalSize && imgRect && (
                      <ActionOverlay
                        action={curDS.isAfter ? null : currentAction}
                        decodedMasks={masksVisibleAtStep ? visibleMasks : []}
                        imgNaturalSize={imgNaturalSize}
                        imgRect={imgRect}
                        maskOpacity={maskOpacityAtStep}
                      />
                    )}
                  </div>
                </>
              )}

              {/* Action badge */}
              {currentAction && (
                <div style={{
                  position: "absolute", top: 10, left: 10,
                  background: "rgba(10,15,30,.88)", backdropFilter: "blur(4px)",
                  border: `1px solid ${actionColor(currentAction.action_type)}`,
                  borderRadius: 8, padding: "6px 12px",
                  color: curDS.isAfter ? "#475569" : actionColor(currentAction.action_type),
                  fontSize: "0.82rem", fontWeight: 700,
                  display: "flex", alignItems: "center", gap: 8,
                }}>
                  <span style={{ fontSize: "1rem" }}>{curDS.isAfter ? "✓" : actionIcon(currentAction.action_type)}</span>
                  {curDS.isAfter ? "Applied" : describeAction(currentAction)}
                </div>
              )}

              {/* Step counter */}
              <div style={{
                position: "absolute", bottom: 10, right: 10,
                background: "rgba(10,15,30,.8)", borderRadius: 6,
                padding: "3px 10px", fontSize: "0.75rem", color: "#64748b",
              }}>
                Step {step + 1} / {displaySteps.length}
              </div>
            </div>

            {/* ── Below image: size + scrubber + controls ── */}
            {/* Image size */}
            {imgNaturalSize && (
              <div style={{ fontSize: "0.7rem", color: "#475569", marginTop: 6, padding: "0 2px" }}>
                {imgNaturalSize.w} × {imgNaturalSize.h} px
              </div>
            )}

            {/* Scrubber */}
            <div style={{ marginTop: 6, padding: "0 2px" }}>
              <input
                type="range" min={0} max={displaySteps.length - 1} value={step}
                onChange={e => { setPlaying(false); setStep(+e.target.value); }}
                style={{ width: "100%", accentColor: "#22d3ee" }}
              />
              <div style={{ display: "flex", justifyContent: "space-between",
                fontSize: "0.68rem", color: "#475569", marginTop: 2 }}>
                <span>{fmtTime(actions[0]?.created_at)}</span>
                <span>{fmtTime(actions[actions.length - 1]?.created_at)}</span>
              </div>
            </div>

            {/* Playback controls — row 1: transport */}
            <div style={{
              marginTop: 8, display: "flex", alignItems: "center", gap: 8,
              background: "#0f172a", borderRadius: 10, padding: "8px 12px",
              border: "1px solid #1e293b",
            }}>
              <button onClick={() => setStep(0)} title="First" style={btnStyle}>⏮</button>
              <button onClick={() => setStep(s => Math.max(0, s - 1))} title="Prev"
                style={btnStyle} disabled={step === 0}>◀</button>
              <button onClick={() => setPlaying(p => !p)}
                style={{ ...btnStyle, background: playing ? "#f87171" : "#22d3ee",
                  color: "#0f172a", fontWeight: 700, minWidth: 72 }}>
                {playing ? "⏸ Pause" : "▶ Play"}
              </button>
              <button onClick={() => setStep(s => Math.min(displaySteps.length - 1, s + 1))} title="Next"
                style={btnStyle} disabled={step >= displaySteps.length - 1}>▶</button>
              <button onClick={() => setStep(displaySteps.length - 1)} title="Last"
                style={btnStyle}>⏭</button>

              <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
                {/* Real-time toggle */}
                <button type="button" onClick={() => setRealTime(r => !r)}
                  title={realTime ? "Real-time mode" : "Uniform mode"}
                  style={{
                    ...btnStyle,
                    background: realTime ? "rgba(250,204,21,.18)" : "transparent",
                    border: `1px solid ${realTime ? "#facc15" : "#1e293b"}`,
                    color: realTime ? "#facc15" : "#64748b",
                    fontSize: "0.7rem", padding: "3px 8px", whiteSpace: "nowrap",
                  }}>⏱ Real-time</button>

                <span style={{ color: "#334155" }}>|</span>

                {/* Speed */}
                {[1, 2, 4, 8].map(x => (
                  <button key={x} onClick={() => setSpeedMult(x)}
                    style={{
                      ...btnStyle,
                      background: speedMult === x ? "rgba(34,211,238,.2)" : "transparent",
                      border: `1px solid ${speedMult === x ? "#22d3ee" : "#1e293b"}`,
                      color: speedMult === x ? "#22d3ee" : "#64748b",
                      fontSize: "0.7rem", padding: "3px 7px",
                    }}>{x}×</button>
                ))}
              </div>
            </div>
            </div>{/* end column */}
          </div>

          {/* ── Right: action timeline ── */}
          <div style={{
            flex: "0 0 280px", maxHeight: "72vh", overflowY: "auto",
            background: "#0f172a", borderRadius: 10, border: "1px solid #1e293b",
          }}>
            <div style={{
              padding: "10px 14px", borderBottom: "1px solid #1e293b",
              fontSize: "0.75rem", color: "#64748b", fontWeight: 700,
              textTransform: "uppercase", letterSpacing: ".06em",
              display: "flex", justifyContent: "space-between",
            }}>
              <span>Timeline</span>
              <span>{displaySteps.filter(s => !s.isAfter).length} actions</span>
            </div>
            {displaySteps.map((ds, dispIdx) => {
              if (ds.isAfter) return null; // synthetic after-state — not shown in timeline
              // This "before" step spans dispIdx (before) and possibly dispIdx+1 (after)
              const afterIdx = displaySteps[dispIdx + 1]?.isAfter ? dispIdx + 1 : dispIdx;
              const isCurrent = step === dispIdx || step === afterIdx;
              const isPast    = step > afterIdx;
              const color     = actionColor(ds.action.action_type);
              return (
                <div
                  key={ds.action.id ?? dispIdx}
                  onClick={() => { setPlaying(false); setStep(dispIdx); }}
                  style={{
                    display: "flex", alignItems: "flex-start", gap: 10,
                    padding: "8px 14px", cursor: "pointer",
                    background: isCurrent ? `${color}18` : "transparent",
                    borderLeft: isCurrent ? `3px solid ${color}` : "3px solid transparent",
                    borderBottom: "1px solid #0f172a",
                    opacity: !isCurrent && !isPast ? 0.45 : 1,
                    transition: "background .12s",
                  }}
                >
                  <span style={{ fontSize: "1rem", lineHeight: 1.4 }}>{actionIcon(ds.action.action_type)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{
                      fontSize: "0.75rem", color: isCurrent ? color : (isPast ? "#94a3b8" : "#475569"),
                      fontWeight: isCurrent ? 700 : 400,
                      whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                    }}>
                      {describeAction(ds.action)}
                    </div>
                    <div style={{ fontSize: "0.65rem", color: "#334155", marginTop: 2 }}>
                      {fmtTime(ds.action.created_at)}
                      {elapsed(actions, ds.realIdx) && (
                        <span style={{ marginLeft: 6, color: "#1e3a5f" }}>{elapsed(actions, ds.realIdx)}</span>
                      )}
                      {ds.action.username && (
                        <span style={{ marginLeft: 6, color: "#1e3a5f" }}>@{ds.action.username}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!loading && queryId && actions.length === 0 && !error && (
        <div style={{ textAlign: "center", padding: 60, color: "#475569" }}>
          No actions recorded for query {queryId} yet.
        </div>
      )}
    </div>
  );
}

const btnStyle = {
  background: "rgba(255,255,255,.05)", border: "1px solid #1e293b",
  borderRadius: 6, color: "#94a3b8", cursor: "pointer",
  padding: "4px 10px", fontSize: "0.85rem",
};
