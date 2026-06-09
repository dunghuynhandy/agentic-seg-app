import React, { useRef, useEffect, useState, useCallback } from "react";
import api from "../api";
import { logAction as trackAction } from "../utils/actionLogger";

const GCS_BASE = "https://storage.googleapis.com/falcon-vlm-labeling-data/version_2/";

// ── COCO compressed-RLE decoder ───────────────────────────────────────────────
function decodeCOCOString(countsStr) {
  const cnts = [];
  let p = 0;
  while (p < countsStr.length) {
    let x = 0, k = 0, more = true;
    while (more) {
      const c = countsStr.charCodeAt(p++) - 48;
      x |= (c & 0x1f) << (5 * k++);
      more = (c & 0x20) !== 0;
      if (!more && (c & 0x10)) x |= -1 << (5 * k); // sign-extend negatives
    }
    if (cnts.length > 2) x += cnts[cnts.length - 2];
    cnts.push(x);
  }
  return cnts;
}

function decodeMask(item) {
  const rleObj   = item?.rle ?? item;
  const colorIdx = item?.mask_index ?? null;
  const [H, W]   = rleObj.size;
  if (!H || !W) throw new Error(`Invalid size: [${H}, ${W}]`);

  const counts =
    typeof rleObj.counts === "string" ? decodeCOCOString(rleObj.counts) :
    Array.isArray(rleObj.counts)      ? rleObj.counts : null;
  if (!counts) throw new Error("counts must be a string or array");

  const colMajor = new Uint8Array(H * W);
  let pos = 0, fg = 0;
  for (const run of counts) {
    const end = Math.min(pos + run, colMajor.length);
    if (fg) colMajor.fill(1, pos, end);
    pos = end; fg ^= 1;
  }
  return { colMajor, H, W, colorIdx };
}

// 12-colour palette (RGB)
const PALETTE = [
  [255,  82,  82], [ 82, 255, 107], [ 82, 166, 255],
  [255, 200,  82], [200,  82, 255], [ 82, 255, 220],
  [255, 140,  82], [140, 255,  82], [ 82, 220, 255],
  [255,  82, 200], [255, 255,  82], [ 82,  82, 255],
];


// ── Image layout ──────────────────────────────────────────────────────────────
function getImgLayout(naturalSize, displaySize) {
  const imgAr  = naturalSize.w / naturalSize.h;
  const canvAr = displaySize.w / displaySize.h;
  let imgW, imgH;
  if (imgAr > canvAr) { imgW = displaySize.w; imgH = displaySize.w / imgAr; }
  else                { imgH = displaySize.h; imgW = displaySize.h * imgAr;  }
  return { imgW, imgH, imgX: (displaySize.w - imgW) / 2, imgY: (displaySize.h - imgH) / 2 };
}

// ── Pixel-perfect mask render via ImageData + drawImage ───────────────────────
// Draws each mask to an offscreen canvas at mask resolution, then scales it to
// the display canvas with drawImage. No sub-pixel gap artifacts at any alpha.
function renderMasks(ctx, decodedMasks, naturalSize, displaySize, activePageStart, activePageEnd, maskOpacity = 0.3) {
  ctx.clearRect(0, 0, displaySize.w, displaySize.h);

  const { imgW, imgH, imgX, imgY } = getImgLayout(naturalSize, displaySize);

  // Shared offscreen canvas — resized per mask
  const off    = document.createElement("canvas");
  const offCtx = off.getContext("2d");

  decodedMasks.forEach(({ colMajor, H, W, colorIdx }, idx) => {
    const onPage    = idx >= activePageStart && idx < activePageEnd;
    const [r, g, b] = PALETTE[colorIdx % PALETTE.length];
    const a         = Math.round(maskOpacity * 255);

    off.width  = W;
    off.height = H;
    const imgData = offCtx.createImageData(W, H);
    const px      = imgData.data;

    // Fill fg pixels in row-major ImageData from column-major mask
    for (let col = 0; col < W; col++) {
      const base = col * H;
      for (let row = 0; row < H; row++) {
        if (!colMajor[base + row]) continue;
        const i = (row * W + col) * 4;
        px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
      }
    }

    offCtx.putImageData(imgData, 0, 0);
    ctx.drawImage(off, 0, 0, W, H, imgX, imgY, imgW, imgH);
  });
}

// ── Wave animation on hovered / selected mask ─────────────────────────────────
const WAVE_SPEED = 0.55;
const WAVE_COUNT = 3;
const WAVE_WIDTH = 0.18;

function startMaskWave(rippleCanvas, colMajor, maskH, maskW, imgX, imgY, imgW, imgH, color) {
  const [cr, cg, cb] = color;
  const ripCtx = rippleCanvas.getContext("2d");

  // Build per-pixel data at mask resolution
  const flat = [];
  let sumX = 0, sumY = 0;
  for (let col = 0; col < maskW; col++) {
    const base = col * maskH;
    for (let row = 0; row < maskH; row++) {
      if (colMajor[base + row]) { flat.push(col, row); sumX += col; sumY += row; }
    }
  }
  const n = flat.length / 2;
  if (n === 0) return () => {};

  const cx = sumX / n, cy = sumY / n;
  const dist   = new Float32Array(n);
  const idxArr = new Int32Array(n);
  const isEdge = new Uint8Array(n);
  let maxDist = 0;

  for (let i = 0; i < n; i++) {
    const col = flat[i * 2], row = flat[i * 2 + 1];
    const d = Math.sqrt((col - cx) ** 2 + (row - cy) ** 2);
    dist[i] = d; idxArr[i] = (row * maskW + col) * 4;
    if (d > maxDist) maxDist = d;
  }
  if (maxDist === 0) maxDist = 1;
  for (let i = 0; i < n; i++) dist[i] /= maxDist;

  for (let i = 0; i < n; i++) {
    const col = flat[i * 2], row = flat[i * 2 + 1];
    let edge = false;
    outer: for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dc && !dr) continue;
        const nc = col + dc, nr = row + dr;
        if (nc < 0 || nc >= maskW || nr < 0 || nr >= maskH || !colMajor[nc * maskH + nr]) {
          edge = true; break outer;
        }
      }
    }
    isEdge[i] = edge ? 1 : 0;
  }

  const off    = document.createElement("canvas");
  off.width    = maskW; off.height = maskH;
  const offCtx = off.getContext("2d");
  const imgData = offCtx.createImageData(maskW, maskH);
  const pixels  = imgData.data;
  const startTime = performance.now();
  const displayCx = imgX + cx * (imgW / maskW);
  const displayCy = imgY + cy * (imgH / maskH);
  let rafId;

  function frame(now) {
    const t = (now - startTime) / 1000;
    pixels.fill(0);

    for (let i = 0; i < n; i++) {
      const d = dist[i], idx = idxArr[i], edge = isEdge[i];
      const phase = (((d - t * WAVE_SPEED) % 1) + 1) % 1;
      let waveVal = 0;
      for (let w = 0; w < WAVE_COUNT; w++) {
        const center = w / WAVE_COUNT;
        let delta = Math.abs(phase - center);
        if (delta > 0.5) delta = 1 - delta;
        const bell = Math.max(0, 1 - (delta / (WAVE_WIDTH * 0.5)) ** 2);
        if (bell > waveVal) waveVal = bell;
      }
      const intensity = 0.12 + 0.88 * waveVal;
      if (edge) {
        const eb = 0.55 + 0.45 * waveVal;
        pixels[idx]     = Math.round(cr + (255 - cr) * eb);
        pixels[idx + 1] = Math.round(cg + (255 - cg) * eb);
        pixels[idx + 2] = Math.round(cb + (255 - cb) * eb);
        pixels[idx + 3] = Math.round(160 + 95 * waveVal);
      } else {
        pixels[idx]     = cr;
        pixels[idx + 1] = cg;
        pixels[idx + 2] = cb;
        pixels[idx + 3] = Math.round(255 * intensity * 0.55);
      }
    }
    offCtx.putImageData(imgData, 0, 0);
    ripCtx.clearRect(0, 0, rippleCanvas.width, rippleCanvas.height);
    ripCtx.drawImage(off, 0, 0, maskW, maskH, imgX, imgY, imgW, imgH);

    // Pulsing glow dot at centroid
    const gp   = 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * WAVE_SPEED * WAVE_COUNT);
    const dotR = 4 + 3 * gp;
    const grad = ripCtx.createRadialGradient(displayCx, displayCy, 0, displayCx, displayCy, dotR * 3);
    grad.addColorStop(0,   `rgba(255,255,255,${(0.7 + 0.3 * gp).toFixed(2)})`);
    grad.addColorStop(0.4, `rgba(${cr},${cg},${cb},${(0.5 * gp).toFixed(2)})`);
    grad.addColorStop(1,   `rgba(${cr},${cg},${cb},0)`);
    ripCtx.beginPath();
    ripCtx.arc(displayCx, displayCy, dotR * 3, 0, Math.PI * 2);
    ripCtx.fillStyle = grad;
    ripCtx.fill();

    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(rafId);
    ripCtx.clearRect(0, 0, rippleCanvas.width, rippleCanvas.height);
  };
}

// ── Draw point dots on draw canvas ────────────────────────────────────────────
function renderPointDots(ctx, points, naturalSize, displaySize) {
  if (!points.length || !naturalSize || !displaySize) return;
  const { imgW, imgH, imgX, imgY } = getImgLayout(naturalSize, displaySize);
  points.forEach(({ x, y, label }) => {
    const dx = imgX + (x / naturalSize.w) * imgW;
    const dy = imgY + (y / naturalSize.h) * imgH;
    const color = label === 1 ? "#4ade80" : "#f87171";
    ctx.beginPath();
    ctx.arc(dx, dy, 7, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
  });
}

// ── Component ─────────────────────────────────────────────────────────────────
export default function SegImageCanvas({
  currentExample,
  pageStatus,
  selectedMaskIndex,
  setSelectedMaskIndex,
  hoveredMaskIndex,
  setHoveredMaskIndex,
  activePageStart = 0,
  activePageEnd   = Infinity,
  onAddMask,           // callback(maskItem) — Shift+drag / point mode → SAM2
  onRemoveMask,        // callback(idx)     — Alt+drag   → remove masks in box
  masksVisible  = true,      // toggle hide/show all masks
  maskOpacity   = 0.3,       // 0–1 mask fill opacity
  maxImgHeight  = undefined, // constrain image height (keeps aspect ratio)
}) {
  const imgRef    = useRef(null);
  const canvasRef = useRef(null);
  const rippleRef = useRef(null);
  const drawRef   = useRef(null);
  const innerRef  = useRef(null); // transformable zoom wrapper
  // Zoom stored in refs so transforms don't trigger re-renders
  const zoomRef   = useRef(1);
  const panXRef   = useRef(0);
  const panYRef   = useRef(0);
  const [zoomLevel, setZoomLevel] = useState(1);
  const zKeyRef = useRef(false);
  const [drawing, setDrawing]     = useState(null);
  const [predicting, setPredicting] = useState(false);
  const [heldKey, setHeldKey]     = useState(null);
  const [naturalSize, setNaturalSize] = useState(null);
  const [displaySize, setDisplaySize] = useState(null);
  const [decodedMasks, setDecodedMasks] = useState([]);

  // ── Point mode state ─────────────────────────────────────────────────────
  const [pointMode, setPointMode]             = useState(false);
  const [pendingPoints, setPendingPoints]     = useState([]);
  const [pointPredicting, setPointPredicting] = useState(false);
  const previewRleRef = useRef(null); // latest preview RLE — committed on P release

  const Rles    = currentExample?.rles ?? [];
  const queryId = currentExample?.query_id;

  // ── Decode — full re-decode only on new image ─────────────────────────────
  useEffect(() => {
    if (!Rles.length) { setDecodedMasks([]); return; }
    const results = [];
    for (const item of Rles) {
      try { results.push(decodeMask(item)); }
      catch (e) { console.warn("[SegMask] decode error:", e.message); results.push(null); }
    }
    setDecodedMasks(results.filter(Boolean));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryId]);

  // ── Sync decodedMasks when Rles changes (removal OR addition) ────────────
  useEffect(() => {
    if (!Rles.length) { setDecodedMasks([]); return; }

    setDecodedMasks(prev => {
      const valid          = new Set(Rles.map(r => r?.mask_index));
      const decodedIds     = new Set(prev.map(m => m.colorIdx));

      // Remove masks that were deleted from Rles
      const kept = prev.filter(m => m.colorIdx == null || valid.has(m.colorIdx));

      // Decode any Rles items that aren't in decodedMasks yet (newly added)
      const added = [];
      for (const item of Rles) {
        const id = item?.mask_index;
        if (id != null && !decodedIds.has(id)) {
          try { added.push(decodeMask(item)); }
          catch (e) { console.warn("[SegMask] decode error (new mask):", e.message); }
        }
      }

      if (added.length === 0 && kept.length === prev.length) return prev;
      return [...kept, ...added];
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Rles.length]);

  // ── Track display size (offsetWidth/Height — unaffected by CSS transforms) ──
  const updateDisplaySize = useCallback(() => {
    if (!imgRef.current) return;
    const w = imgRef.current.offsetWidth;
    const h = imgRef.current.offsetHeight;
    if (w > 0 && h > 0) setDisplaySize({ w, h });
  }, []);

  // ── Zoom helpers ─────────────────────────────────────────────────────────
  const applyTransform = useCallback(() => {
    if (!innerRef.current) return;
    const z = zoomRef.current, x = panXRef.current, y = panYRef.current;
    innerRef.current.style.transform = `translate(${x}px,${y}px) scale(${z})`;
    innerRef.current.style.transformOrigin = "0 0";
    setZoomLevel(z);
  }, []);

  const zoomAt = useCallback((clientX, clientY, factor) => {
    const outer = innerRef.current?.parentElement;
    if (!outer) return;
    const rect = outer.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    const z = zoomRef.current;
    const newZ = Math.max(0.5, Math.min(8, z * factor));
    const ratio = newZ / z;
    zoomRef.current = newZ;
    panXRef.current = cx - (cx - panXRef.current) * ratio;
    panYRef.current = cy - (cy - panYRef.current) * ratio;
    applyTransform();
    // Store full transform normalized by container width so replay can reproduce it
    trackAction(currentExampleRef.current?.query_id, "zoom", {
      action:    factor > 1 ? "in" : "out",
      level:     +newZ.toFixed(4),
      pan_x_pct: +(panXRef.current / rect.width).toFixed(4),
      pan_y_pct: +(panYRef.current / rect.width).toFixed(4), // both divided by width
    });
  }, [applyTransform]);

  const resetZoom = useCallback((silent = false) => {
    zoomRef.current = 1; panXRef.current = 0; panYRef.current = 0;
    applyTransform();
    if (!silent) trackAction(currentExampleRef.current?.query_id, "zoom",
      { action: "reset", level: 1, pan_x_pct: 0, pan_y_pct: 0 });
  }, [applyTransform]);

  // Reset zoom on image change — silent (not a user action)
  useEffect(() => { resetZoom(true); }, [queryId, resetZoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mouse coords → canvas pixel coords (divide by zoom since getBCR is visual)
  const evToCanvas = (e, el) => {
    const rect = el.getBoundingClientRect();
    const z = zoomRef.current;
    return { x: (e.clientX - rect.left) / z, y: (e.clientY - rect.top) / z };
  };

  useEffect(() => {
    if (!imgRef.current) return;
    updateDisplaySize();
    const ro = new ResizeObserver(updateDisplaySize);
    ro.observe(imgRef.current);
    return () => ro.disconnect();
  }, [queryId, updateDisplaySize]);

  const onImgLoad = useCallback(() => {
    if (!imgRef.current) return;
    setNaturalSize({ w: imgRef.current.naturalWidth, h: imgRef.current.naturalHeight });
    updateDisplaySize();
  }, [updateDisplaySize]);

  // ── Render mask overlay ───────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!naturalSize || !displaySize || !decodedMasks.length || !masksVisible) {
      ctx.clearRect(0, 0, canvas.width, canvas.height); return;
    }
    canvas.width  = displaySize.w;
    canvas.height = displaySize.h;
    renderMasks(ctx, decodedMasks, naturalSize, displaySize, activePageStart, activePageEnd, maskOpacity);
  }, [decodedMasks, naturalSize, displaySize, activePageStart, activePageEnd, masksVisible, maskOpacity]);

  // ── Wave ripple on hovered / selected mask ───────────────────────────────
  const activeIdx = hoveredMaskIndex ?? selectedMaskIndex;

  useEffect(() => {
    const canvas = rippleRef.current;
    if (!canvas) return;
    const ctx   = canvas.getContext("2d");
    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (activeIdx == null || !naturalSize || !displaySize || !decodedMasks.length) {
      clear(); return;
    }
    const mask = decodedMasks[activeIdx];
    if (!mask) { clear(); return; }

    canvas.width  = displaySize.w;
    canvas.height = displaySize.h;
    const { imgW, imgH, imgX, imgY } = getImgLayout(naturalSize, displaySize);
    const color = PALETTE[(mask.colorIdx ?? activeIdx) % PALETTE.length];
    return startMaskWave(canvas, mask.colMajor, mask.H, mask.W, imgX, imgY, imgW, imgH, color);
  }, [activeIdx, decodedMasks, naturalSize, displaySize]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Clear points ─────────────────────────────────────────────────────────
  const clearPoints = useCallback(() => {
    setPendingPoints([]);
    previewRleRef.current = null;
  }, []);

  // Clear on example change
  useEffect(() => {
    setPointMode(false);
    clearPoints();
  }, [currentExample?.query_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentExampleRef  = useRef(null);
  useEffect(() => { currentExampleRef.current = currentExample; }, [currentExample]);
  const RlesRef = useRef([]);
  useEffect(() => { RlesRef.current = currentExample?.rles ?? []; }, [currentExample?.rles]);
  const pendingPointsRef = useRef([]);
  useEffect(() => { pendingPointsRef.current = pendingPoints; }, [pendingPoints]);

  // ── Track Z / Alt / Shift / P (hold) / Escape keys ───────────────────────
  useEffect(() => {
    const down = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "z" || e.key === "Z") zKeyRef.current = true;
      if (e.key === "x" || e.key === "X") { resetZoom(false); }
      if ((e.key === "p" || e.key === "P") && !e.repeat) setPointMode(true);
      if (e.key === "Escape") { setPointMode(false); clearPoints(); }
      if (e.altKey)        setHeldKey("alt");
      else if (e.shiftKey) setHeldKey("shift");
    };
    const up = async (e) => {
      if (e.key === "z" || e.key === "Z") zKeyRef.current = false;
      if (e.key === "p" || e.key === "P") {
        setPointMode(false);
        const rle    = previewRleRef.current;
        const ex     = currentExampleRef.current;
        const points = pendingPointsRef.current;
        if (rle && ex?.query_id) {
          try {
            trackAction(ex.query_id, "predict_by_point", { points });
            const res = await api.post("/seg_labeling/save_mask",
              { query_id: ex.query_id, rle });
            onAddMask?.(res.data);
            trackAction(ex.query_id, "mask_added",
              { mask_index: res.data.mask_index, rle: res.data.rle });
          } catch (err) {
            console.error("[SAM2] save_mask failed:", err);
          }
        }
        clearPoints();
      }
      setHeldKey(null);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup",   up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [clearPoints, resetZoom, onAddMask]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Point mode: preview predict only — final save happens on P release ────
  const predictFromPoints = useCallback(async (points) => {
    if (!naturalSize || !currentExample?.query_id || !points.length) return;
    setPointPredicting(true);
    try {
      const res = await api.post("/seg_labeling/predict_mask_from_point", {
        image_name: currentExample.image_name,
        width:      naturalSize.w,
        height:     naturalSize.h,
        query_id:   currentExample.query_id,
        points,
        preview:    true,  // no DB save — committed on P release
      });
      previewRleRef.current = res.data.rle;
    } catch (err) {
      console.error("[SAM2] predict_mask_from_point failed:", err);
    } finally {
      setPointPredicting(false);
    }
  }, [naturalSize, currentExample]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Draw-box + point-dots overlay ─────────────────────────────────────────
  useEffect(() => {
    const canvas = drawRef.current;
    if (!canvas || !displaySize) return;
    canvas.width  = displaySize.w;
    canvas.height = displaySize.h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw pending point dot while prediction is in flight
    if (pointMode && pendingPoints.length) {
      renderPointDots(ctx, pendingPoints, naturalSize, displaySize);
    }

    if (!drawing) return;
    const { x0, y0, x1, y1, mode } = drawing;
    const x = Math.min(x0, x1), y = Math.min(y0, y1);
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
    const isRemove = mode === "remove";
    ctx.strokeStyle = isRemove ? "#f87171" : "#facc15";
    ctx.lineWidth   = 2;
    ctx.setLineDash([6, 3]);
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle   = isRemove ? "rgba(248,113,113,0.08)" : "rgba(250,204,21,0.08)";
    ctx.fillRect(x, y, w, h);
  }, [drawing, displaySize, pointMode, pendingPoints, naturalSize]);

  // Helper: display coords → image pixel coords
  const toImgCoords = useCallback((cx, cy) => {
    if (!naturalSize || !displaySize) return { ix: 0, iy: 0 };
    const { imgW, imgH, imgX, imgY } = getImgLayout(naturalSize, displaySize);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    return {
      ix: Math.round(clamp((cx - imgX) / imgW * naturalSize.w, 0, naturalSize.w)),
      iy: Math.round(clamp((cy - imgY) / imgH * naturalSize.h, 0, naturalSize.h)),
    };
  }, [naturalSize, displaySize]);

  const onDrawMouseDown = useCallback((e) => {
    if (pointMode) return; // point mode handled separately
    if (!e.altKey && !e.shiftKey) return;
    e.preventDefault();
    const { x, y } = evToCanvas(e, drawRef.current);
    setDrawing({ mode: e.shiftKey ? "add" : "remove", x0: x, y0: y, x1: x, y1: y });
  }, [pointMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDrawMouseMove = useCallback((e) => {
    if (!drawing) return;
    const { x, y } = evToCanvas(e, drawRef.current);
    setDrawing(d => ({ ...d, x1: x, y1: y }));
  }, [drawing]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDrawMouseUp = useCallback(async (e) => {
    if (!drawing) return;
    const { x, y } = evToCanvas(e, drawRef.current);
    const d = { ...drawing, x1: x, y1: y };
    setDrawing(null);

    const p0 = toImgCoords(d.x0, d.y0);
    const p1 = toImgCoords(d.x1, d.y1);
    const box = {
      x1: Math.min(p0.ix, p1.ix), y1: Math.min(p0.iy, p1.iy),
      x2: Math.max(p0.ix, p1.ix), y2: Math.max(p0.iy, p1.iy),
    };
    if (box.x2 - box.x1 < 4 || box.y2 - box.y1 < 4) return; // too small

    if (d.mode === "add") {
      // ── SAM2 predict ───────────────────────────────────────────────────────
      if (!naturalSize || !currentExample?.query_id) return;
      trackAction(currentExample.query_id, "predict_by_box", { box }); // log before API for correct order
      setPredicting(true);
      try {
        const res = await api.post("/seg_labeling/predict_mask", {
          image_name: currentExample.image_name,
          width:      naturalSize.w,
          height:     naturalSize.h,
          query_id:   currentExample.query_id,
          box,
        });
        onAddMask?.(res.data);
        trackAction(currentExample.query_id, "mask_added",
          { mask_index: res.data.mask_index, rle: res.data.rle });
      } catch (err) {
        console.error("[SAM2] predict_mask failed:", err);
      } finally {
        setPredicting(false);
      }

    } else if (d.mode === "remove") {
      // ── Remove masks whose bounding box is COMPLETELY inside the drawn box ──
      if (!naturalSize || !decodedMasks.length) return;
      const toRemove = [];

      decodedMasks.forEach(({ colMajor, H, W }, idx) => {
        // Convert drawn box from image coords → this mask's pixel coords
        const bx1 = box.x1 / naturalSize.w * W;
        const by1 = box.y1 / naturalSize.h * H;
        const bx2 = box.x2 / naturalSize.w * W;
        const by2 = box.y2 / naturalSize.h * H;

        // Compute mask's fg bounding box
        let minCol = W, maxCol = -1, minRow = H, maxRow = -1;
        for (let col = 0; col < W; col++) {
          const base = col * H;
          for (let row = 0; row < H; row++) {
            if (colMajor[base + row]) {
              if (col < minCol) minCol = col;
              if (col > maxCol) maxCol = col;
              if (row < minRow) minRow = row;
              if (row > maxRow) maxRow = row;
            }
          }
        }
        if (maxCol === -1) return; // no fg pixels

        // Mask is completely inside drawn box?
        if (minCol >= bx1 && maxCol <= bx2 && minRow >= by1 && maxRow <= by2) {
          toRemove.push(idx);
        }
      });

      if (!toRemove.length) return;

      // Single action log entry — store full mask data for accurate replay
      const removedMasks = toRemove.map(listIdx => ({
        mask_index: RlesRef.current[listIdx]?.mask_index ?? listIdx,
        rle:        RlesRef.current[listIdx]?.rle ?? null,
      }));
      trackAction(currentExample?.query_id, "remove_by_box", { box, removed_masks: removedMasks });

      // Remove from highest list index to lowest; silent=true skips individual delete_mask logs
      for (let i = toRemove.length - 1; i >= 0; i--) {
        onRemoveMask?.(toRemove[i], true);
      }
    }
  }, [drawing, toImgCoords, naturalSize, displaySize, currentExample,
      decodedMasks, onAddMask, onRemoveMask]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Click-to-select OR point placement ───────────────────────────────────
  const handleClick = useCallback((e) => {
    if (pointMode) {
      if (!naturalSize || !currentExample?.query_id) return;
      const { x: cx, y: cy } = evToCanvas(e, drawRef.current);
      const { ix, iy } = toImgCoords(cx, cy);
      const label = e.ctrlKey ? 0 : 1; // Ctrl = background
      setPendingPoints(prev => {
        const newPoints = [...prev, { x: ix, y: iy, label }];
        predictFromPoints(newPoints);
        return newPoints;
      });
      return;
    }
    if (!naturalSize || !displaySize || !decodedMasks.length) return;
    const { x: cx, y: cy } = evToCanvas(e, canvasRef.current);
    const { imgW, imgH, imgX, imgY } = getImgLayout(naturalSize, displaySize);

    let hit = null;
    for (let idx = decodedMasks.length - 1; idx >= 0; idx--) {
      const { colMajor, H, W } = decodedMasks[idx];
      const mx = Math.floor(((cx - imgX) / imgW) * W);
      const my = Math.floor(((cy - imgY) / imgH) * H);
      if (mx >= 0 && mx < W && my >= 0 && my < H && colMajor[mx * H + my]) {
        hit = idx; break;
      }
    }
    const newSel = hit === selectedMaskIndex ? null : hit;
    if (newSel !== null) {
      const maskIndex = Rles[newSel]?.mask_index ?? newSel;
      trackAction(currentExample?.query_id, "select_mask", { mask_index: maskIndex });
    }
    setSelectedMaskIndex?.(newSel);
  }, [pointMode, pendingPoints, predictFromPoints, toImgCoords,
      decodedMasks, naturalSize, displaySize, selectedMaskIndex,
      setSelectedMaskIndex, currentExample]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!currentExample?.image_name) return null;

  return (
    <div style={{ position: "relative", width: "100%", overflow: "hidden" }}>
      <div ref={innerRef} style={{ position: "relative", display: "inline-block", width: "100%", transformOrigin: "0 0" }}>
        <img
          ref={imgRef}
          key={queryId}
          src={`${GCS_BASE}${currentExample.image_name}`}
          alt={currentExample.image_name}
          className="img-fluid border border-dark"
          style={{
            width: "100%", objectFit: "contain", display: "block",
            opacity: pageStatus === "Image Loading" ? 0.6 : 1,
            outline: pointMode ? "2px solid #22d3ee" : "none",
          }}
          onLoad={onImgLoad}
        />
        {naturalSize && displaySize && (
          <>
            <canvas
              ref={canvasRef}
              width={displaySize.w} height={displaySize.h}
              style={{
                position: "absolute", left: 0, top: 0,
                width: displaySize.w, height: displaySize.h,
                pointerEvents: decodedMasks.length > 0 && !pointMode ? "auto" : "none",
                cursor:        decodedMasks.length > 0 && !pointMode ? "pointer" : "default",
              }}
              onClick={!pointMode ? handleClick : undefined}
            />
            <canvas
              ref={rippleRef}
              width={displaySize.w} height={displaySize.h}
              style={{
                position: "absolute", left: 0, top: 0,
                width: displaySize.w, height: displaySize.h,
                pointerEvents: "none",
              }}
            />
            {/* Draw overlay — always on top; captures all events */}
            <canvas
              ref={drawRef}
              width={displaySize.w} height={displaySize.h}
              style={{
                position: "absolute", left: 0, top: 0,
                width: displaySize.w, height: displaySize.h,
                cursor: pointMode ? "crosshair" :
                        drawing ? (drawing.mode === "remove" ? "cell" : "crosshair") :
                        heldKey ? "pointer" : "default",
                pointerEvents: "auto",
              }}
              onMouseDown={onDrawMouseDown}
              onMouseMove={onDrawMouseMove}
              onMouseUp={onDrawMouseUp}
              onMouseLeave={() => setDrawing(null)}
              onClick={(e) => {
                if (zKeyRef.current) { zoomAt(e.clientX, e.clientY, 1.5); return; }
                if (pointMode || (!e.altKey && !e.shiftKey)) handleClick(e);
              }}
              onContextMenu={(e) => {
                if (!pointMode) return;
                e.preventDefault();
                if (!naturalSize || !currentExample?.query_id) return;
                const { x: cx, y: cy } = evToCanvas(e, drawRef.current);
                const { ix, iy } = toImgCoords(cx, cy);
                setPendingPoints(prev => {
                  const newPoints = [...prev, { x: ix, y: iy, label: 0 }];
                  predictFromPoints(newPoints);
                  return newPoints;
                });
              }}
            />
            {/* Predicting spinner */}
            {predicting && (
              <div style={{
                position: "absolute", inset: 0,
                display: "flex", alignItems: "center", justifyContent: "center",
                background: "rgba(0,0,0,.45)", borderRadius: 4, pointerEvents: "none",
              }}>
                <div style={{
                  width: 42, height: 42, borderRadius: "50%",
                  border: "4px solid rgba(250,204,21,.2)",
                  borderTopColor: "#facc15",
                  animation: "spin .7s linear infinite",
                }} />
              </div>
            )}
            {/* Point mode indicator */}
            {pointMode && (
              <div style={{
                position: "absolute", bottom: 10, left: "50%", transform: "translateX(-50%)",
                display: "flex", gap: 6, alignItems: "center",
                background: "rgba(15,23,42,.88)", border: "1px solid #22d3ee",
                borderRadius: 8, padding: "5px 10px", backdropFilter: "blur(4px)",
                pointerEvents: "none", zIndex: 20, whiteSpace: "nowrap",
              }}>
                <span style={{ color: "#22d3ee", fontSize: "0.75rem", fontWeight: 600 }}>
                  Hold P
                </span>
                {pendingPoints.length > 0 && (
                  <span style={{
                    color: "#94a3b8", fontSize: "0.7rem",
                    background: "rgba(255,255,255,.06)", borderRadius: 4, padding: "1px 6px",
                  }}>
                    {pendingPoints.length} pt{pendingPoints.length !== 1 ? "s" : ""}
                    {pendingPoints.filter(p => p.label === 0).length > 0 &&
                      ` · ${pendingPoints.filter(p => p.label === 0).length} bg`}
                  </span>
                )}
                {pointPredicting && (
                  <div style={{
                    width: 13, height: 13, borderRadius: "50%",
                    border: "2px solid rgba(34,211,238,.25)", borderTopColor: "#22d3ee",
                    animation: "spin .6s linear infinite", flexShrink: 0, marginLeft: 2,
                  }} />
                )}
              </div>
            )}
          </>
        )}
      </div>
      <small className="d-block mt-1 text-muted text-break">{currentExample.image_name}</small>
      <small className="d-block text-muted">
        Click mask · <span style={{color:"#facc15"}}>Shift+drag</span> add ·{" "}
        <span style={{color:"#f87171"}}>Alt+drag</span> remove ·{" "}
        <span style={{color: pointMode ? "#22d3ee" : "#94a3b8", fontWeight: pointMode ? 700 : 400}}>
          Hold P + click
        </span>{" "}
        · Z+Click zoom · X reset
      </small>
    </div>
  );
}
