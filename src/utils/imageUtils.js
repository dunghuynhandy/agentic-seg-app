/**
 * Compute displayed width, height, and scale from natural dimensions.
 */
import {
  MAX_DISPLAY_W,
  MAX_DISPLAY_H,
  MIN_DISPLAY_W,
  MIN_DISPLAY_H,
  APP_ID,
} from "./constants.json";

/**
 * Compute displayed width, height, and scale from natural dimensions
 * while respecting both min and max bounds.
 */
export function computeDisplayFromNatural(nw, nh) {
  // First scale down based on max
  let s = Math.min(1, MAX_DISPLAY_W / nw, MAX_DISPLAY_H / nh);
  let w = nw * s;
  let h = nh * s;

  // If the result is smaller than min size, enlarge until min reached
  const scaleUpW = MIN_DISPLAY_W / w;
  const scaleUpH = MIN_DISPLAY_H / h;

  const s2 = Math.max(1, scaleUpW, scaleUpH);

  // Final scale should NOT exceed 1 (no upscaling beyond natural size)
  const finalScale = Math.min(1, s * s2);

  return {
    w: Math.round(nw * finalScale),
    h: Math.round(nh * finalScale),
    s: finalScale,
  };
}

/**
 * Handle <img> load event to set scaling and dimensions.
 */
export function handleImageLoadAction({
  e,
  setPageStatus,
  setDisplaySize,
  setScale,
}) {
  setPageStatus("Image Loading");

  const nw = e.currentTarget.naturalWidth;
  const nh = e.currentTarget.naturalHeight;
  setNaturalSize({ w: nw, h: nh });

  const { w, h, s } = computeDisplayFromNatural(nw, nh);
  setDisplaySize({ w, h });
  setScale(s);
  setPageStatus("Ready");
}

/**
 * Map mouse event to image coordinates, considering scaling.
 */
export function getCoords(e, imgRef, naturalSize, displaySize) {
  if (!imgRef.current || !naturalSize || !displaySize) {
    return { imgX: -1, imgY: -1 };
  }

  const rect = imgRef.current.getBoundingClientRect();
  const offsetX = e.clientX - rect.left;
  const offsetY = e.clientY - rect.top;

  const scaleX = naturalSize.w / displaySize.w;
  const scaleY = naturalSize.h / displaySize.h;

  return {
    imgX: Math.round(offsetX * scaleX),
    imgY: Math.round(offsetY * scaleY),
  };
}
