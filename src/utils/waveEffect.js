/**
 * Wave animation along a rectangle's edge (white shimmer).
 * Used for hover effect on the main image box.
 */
const WAVE_SPEED = 0.55;

export function runRectEdgeWaveAnimation(ctx, x, y, w, h, startTime, canvasW, canvasH) {
  let rafId;
  const perimeter = 2 * (w + h);
  const segmentLen = perimeter * 0.15;

  function frame(now) {
    const t = (now - startTime) / 1000;
    if (canvasW != null && canvasH != null) ctx.clearRect(0, 0, canvasW, canvasH);
    else ctx.clearRect(x - 4, y - 4, w + 8, h + 8);

    // Base border (red/pink)
    ctx.strokeStyle = "rgba(236, 72, 153, 0.6)";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    // White shimmer segment moving along the perimeter
    const phase = (t * WAVE_SPEED) % 1;
    const segStart = phase * perimeter;
    let acc = 0;
    const pts = [
      [x, y, x + w, y],
      [x + w, y, x + w, y + h],
      [x + w, y + h, x, y + h],
      [x, y + h, x, y],
    ];
    for (const [x0, y0, x1, y1] of pts) {
      const len = Math.hypot(x1 - x0, y1 - y0);
      const segEnd = acc + len;
      if (segEnd >= segStart && acc < segStart + segmentLen) {
        const t0 = Math.max(0, (segStart - acc) / len);
        const t1 = Math.min(1, (segStart + segmentLen - acc) / len);
        const sx = x0 + t0 * (x1 - x0);
        const sy = y0 + t0 * (y1 - y0);
        const ex = x0 + t1 * (x1 - x0);
        const ey = y0 + t1 * (y1 - y0);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.stroke();
      }
      acc = segEnd;
    }

    rafId = requestAnimationFrame(frame);
  }
  rafId = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(rafId);
}
