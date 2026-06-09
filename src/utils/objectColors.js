/** Shared color palette for objects (list dot, box border, thumb border). */
export const OBJECT_COLORS = [
  { r: 236, g: 72, b: 153 },
  { r: 96, g: 165, b: 250 },
  { r: 134, g: 239, b: 172 },
  { r: 250, g: 204, b: 21 },
  { r: 167, g: 139, b: 250 },
];

/**
 * Distinct colors per labeler slot (order matches `labelersForBatch`).
 * Used for dual-labeler "Show boxes: All" so canvas + L-buttons + list dots match.
 */
export const LABELER_COMPARE_PALETTE = [
  { r: 220, g: 53, b: 69 },
  { r: 25, g: 135, b: 84 },
  { r: 13, g: 110, b: 253 },
  { r: 253, g: 126, b: 20 },
  { r: 102, g: 16, b: 242 },
  { r: 13, g: 202, b: 240 },
  { r: 236, g: 72, b: 153 },
  { r: 250, g: 204, b: 21 },
];

export function labelerIdToSlot(labelerId, labelerOrder) {
  if (!Array.isArray(labelerOrder) || labelerOrder.length === 0) return 0;
  const n = Number(labelerId);
  const i = labelerOrder.indexOf(n);
  return i >= 0 ? i : 0;
}

export function getLabelerSlotColorRgb(slot) {
  const c = LABELER_COMPARE_PALETTE[slot % LABELER_COMPARE_PALETTE.length];
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

export function getLabelerSlotColorRgba(slot, alpha = 1) {
  const c = LABELER_COMPARE_PALETTE[slot % LABELER_COMPARE_PALETTE.length];
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}

export function getObjectColor(index) {
  return OBJECT_COLORS[index % OBJECT_COLORS.length];
}

export function getObjectColorRgb(index) {
  const c = getObjectColor(index);
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

export function getObjectColorRgba(index, alpha = 1) {
  const c = getObjectColor(index);
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`;
}
