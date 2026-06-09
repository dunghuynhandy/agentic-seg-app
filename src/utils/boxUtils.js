import api from "../api";

function randomBoxName(length = 15) {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * Delete a box both locally and from the backend.
 *
 * @param {Object} params
 * @param {Object} params.currentExample - The current example object (must contain `query_id`).
 * @param {Object} params.box - The box object to delete (must include `name`).
 * @param {string|number} params.userId - The current user/chunk ID.
 * @param {Function} params.setBoxes - React state setter for boxes.
 * @param {Function} params.setSelectedBoxName - React state setter for selected box name.
 *
 * @returns {Promise<boolean>} - Returns `true` if deletion succeeded, `false` otherwise.
 */
export async function handleBoxDelete({
  currentExample,
  box,
  userId,
  setBoxes,
  setSelectedBoxName,
}) {
  if (!currentExample || !currentExample.query_id) {
    console.warn("handleBoxDelete: invalid currentExample");
    return false;
  }

  if (!box || !box.name) {
    console.warn("handleBoxDelete: invalid box object");
    return false;
  }

  try {
    // 🕐 show waiting cursor
    document.body.style.cursor = "wait";

    // 🔹 Update local state immediately (optimistic UI)
    setBoxes((prev) => prev.filter((b) => b.name !== box.name));
    setSelectedBoxName((prev) => (prev === box.name ? null : prev));

    // 🔹 Send delete request to backend
    await api.post("/clear_box", {
      query_id: currentExample.query_id,
      mask: box.name, // backend expects "mask"
      user_id: userId,
    });

    console.log(`Box '${box.name}' deleted successfully.`);
    return true;
  } catch (error) {
    console.error("Failed to delete box:", error);
    return false;
  } finally {
    // 🖱️ restore default cursor
    document.body.style.cursor = "default";
  }
}

/**
 * Utility: get pointer position relative to image, accounting for scaling.
 */
export function getPointerPos(e, imgRef, naturalSize, displaySize) {
  if (!imgRef.current) return { x: -1, y: -1 };

  const rect = imgRef.current.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  const offsetX = clientX - rect.left;
  const offsetY = clientY - rect.top;

  const scaleX = naturalSize.w / displaySize.w;
  const scaleY = naturalSize.h / displaySize.h;

  return {
    x: Math.round(offsetX * scaleX),
    y: Math.round(offsetY * scaleY),
  };
}

/**
 * Handles pointer down to start drawing a bounding box.
 */
export function handlePointerDownAction({
  e,
  currentExample,
  naturalSize,
  displaySize,
  imgRef,
  setIsDrawing,
  setDrawingBox,
}) {
  if (!currentExample || !naturalSize || !displaySize) return;
  e.preventDefault();

  const { x, y } = getPointerPos(e, imgRef, naturalSize, displaySize);
  setIsDrawing(true);
  setDrawingBox({ x, y, w: 0, h: 0 });
}

/**
 * Handles pointer move to update the bounding box size while drawing.
 */
export function handlePointerMoveAction({
  e,
  isDrawing,
  drawingBox,
  naturalSize,
  displaySize,
  imgRef,
  setDrawingBox,
}) {
  if (!isDrawing || !drawingBox) return;
  e.preventDefault();

  const { x, y } = getPointerPos(e, imgRef, naturalSize, displaySize);
  setDrawingBox({
    ...drawingBox,
    w: x - drawingBox.x,
    h: y - drawingBox.y,
  });
}

/**
 * Handles pointer up to finish drawing and save the box.
 */
export async function handlePointerUpAction({
  e,
  isDrawing,
  drawingBox,
  currentExample,
  selectedChunkId,
  setIsDrawing,
  setBoxes,
  setDrawingBox,
}) {
  if (!isDrawing || !drawingBox) return;
  e.preventDefault();
  setIsDrawing(false);

  const newName = randomBoxName();
  const normalizedBox = {
    x: Math.min(drawingBox.x, drawingBox.x + drawingBox.w),
    y: Math.min(drawingBox.y, drawingBox.y + drawingBox.h),
    w: Math.abs(drawingBox.w),
    h: Math.abs(drawingBox.h),
  };

  if (normalizedBox.w < 5 || normalizedBox.h < 5) return;

  const newBox = { name: newName, box: normalizedBox };
  setBoxes((prev) => [...prev, newBox]);
  setDrawingBox(null);

  try {
    await api.post("/save_box", {
      query_id: currentExample.query_id,
      image_name: currentExample.image_name,
      box: normalizedBox,
      box_name: newName,
      user_id: selectedChunkId,
    });
  } catch (err) {
    console.error("Failed to save box:", err);
  }
}

/**
 * Clear all boxes for the current example (labeling only, no masks).
 */
export async function clearAllBoxes({
  currentExample,
  boxes,
  userId,
  setBoxes,
  setSelectedBoxName,
}) {
  if (!currentExample?.query_id) return false;
  if (!boxes?.length) {
    setBoxes?.([]);
    setSelectedBoxName?.(null);
    return true;
  }
  try {
    document.body.style.cursor = "wait";
    await Promise.all(
      boxes.map((box) =>
        api.post("/clear_box", {
          query_id: currentExample.query_id,
          mask: box.name, // backend expects "mask"
          user_id: userId,
        })
      )
    );
    setBoxes?.([]);
    setSelectedBoxName?.(null);
    return true;
  } catch (err) {
    console.error("Failed to clear boxes:", err);
    return false;
  } finally {
    document.body.style.cursor = "default";
  }
}
