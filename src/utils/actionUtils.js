// src/utils/actionUtils.js
import { saveProgressCache } from "./cacheUtils";
import { queryLog } from "./queryUtils";
import axios from "axios";
import { cocoMaskToPngBase64 } from "./relBase64";
import { tintMaskSync, randomMaskName } from "./maskUtils";
import { getCoords } from "./imageUtils";
/**
 * Handle finishing an example
 * @param {object} params
 */
export async function handleFinishAction({
  currentExample,
  selectedTaskStatus,
  currentId,
  filterData,
  selectedChunkId,
  batchId,
  setPageStatus,
  setMetadata,
  setCurrentId,
}) {
  if (!currentExample || Object.keys(currentExample).length === 0) return;

  setPageStatus("Loading Next Example ...");

  await queryLog({
    query_id: currentExample.query_id,
    status: "done",
    user_id: selectedChunkId,
  });

  setMetadata((prev) =>
    prev.map((item) =>
      item.query_id === currentExample.query_id
        ? { ...item, status: "done" }
        : item
    )
  );

  // ✅ Save progress before moving to next example
  saveProgressCache(selectedTaskStatus, batchId, currentId + 1);

  setCurrentId((prev) => (prev + 1 < filterData.length ? prev + 1 : prev));
  setPageStatus("Ready");
}

export async function handleFinishActionReview({
  currentExample,
  selectedTaskStatus,
  currentId,
  selectedChunkId,
  batchId,
  setPageStatus,
  setMetadata,
}) {
  if (!currentExample || Object.keys(currentExample).length === 0) return;

  setPageStatus("Loading Next Example ...");
  await queryLog({
    query_id: currentExample.query_id,
    status: "done",
    user_id: selectedChunkId,
  });

  setMetadata((prev) =>
    prev.map((item) =>
      item.query_id === currentExample.query_id
        ? { ...item, status: "done" }
        : item
    )
  );

  // ✅ Save progress before moving to next example
  saveProgressCache(selectedTaskStatus, batchId, currentId + 1);
}

/**
 * Handle deleting a specific mask
 */
export async function handleMaskDeleteAction({
  mask,
  currentExample,
  selectedChunkId,
  setPageStatus,
  setSelectedMasks,
  setTintedMasks,
  setSelectedMaskName,
  setPreviewMask,
}) {
  if (!currentExample || Object.keys(currentExample).length === 0) return;

  setPageStatus("Clearing mask...");

  try {
    await api.post("/clear_mask", {
      query_id: currentExample.query_id,
      mask: mask.name,
      user_id: selectedChunkId,
    });

    setSelectedMasks((prev) => prev.filter((m) => m.name !== mask.name));
    setTintedMasks((prev) =>
      prev.filter((_, i) => prev[i]?.name !== mask.name)
    );
    setSelectedMaskName(null);
    setPreviewMask(null);
  } catch (err) {
    console.error("Failed to delete mask:", err);
  } finally {
    setPageStatus("Ready");
  }
}

/**
 * Handle skipping an example
 */
export async function handleSkipAction({
  currentExample,
  selectedTaskStatus,
  currentId,
  filterData,
  selectedChunkId,
  batchId,
  setPageStatus,
  setMetadata,
  setCurrentId,
}) {
  if (!currentExample || Object.keys(currentExample).length === 0) return;

  setPageStatus("Loading Next Example ...");
  // await onClearAll();

  queryLog({
    query_id: currentExample.query_id,
    status: "skip",
    user_id: selectedChunkId,
  });

  setMetadata((prev) =>
    prev.map((item) =>
      item.query_id === currentExample.query_id
        ? { ...item, status: "skip" }
        : item
    )
  );

  saveProgressCache(selectedTaskStatus, batchId, currentId + 1);

  setCurrentId((prev) => (prev + 1 < filterData.length ? prev + 1 : prev));
  setPageStatus("Ready");
}

/**
 * Handle skipping an example
 */
export async function handleSkipActionReview({
  currentExample,
  selectedTaskStatus,
  currentId,
  selectedChunkId,
  batchId,
  setPageStatus,
  setMetadata,
}) {
  if (!currentExample || Object.keys(currentExample).length === 0) return;

  setPageStatus("Loading Next Example ...");

  await queryLog({
    query_id: currentExample.query_id,
    status: "skip",
    user_id: selectedChunkId,
  });

  setMetadata((prev) =>
    prev.map((item) =>
      item.query_id === currentExample.query_id
        ? { ...item, status: "skip" }
        : item
    )
  );

  saveProgressCache(selectedTaskStatus, batchId, currentId + 1);
  setPageStatus("Ready");
}

// src/utils/requestUtils.js
import api from "../api";

/**
 * Send a single-point commit request (for final mask generation).
 */
export async function requestCommit({ pt, currentExample, abortController }) {
  if (abortController.current) abortController.current.abort();
  abortController.current = new AbortController();

  const res = await api.post(
    "/click/",
    {
      image_name: currentExample?.image_name,
      points: [{ ...pt, label: 1 }],
    },
    { signal: abortController.current.signal }
  );

  return res.data;
}

/**
 * Send a multi-point commit request (for final mask generation from multiple points).
 */
export async function requestCommitPoints({
  pts,
  currentExample,
  abortController,
}) {
  if (abortController.current) abortController.current.abort();
  abortController.current = new AbortController();

  const res = await api.post(
    "/click/",
    {
      image_name: currentExample?.image_name,
      points: pts.map((p) => ({ ...p, label: 1 })),
    },
    { signal: abortController.current.signal }
  );

  return res.data;
}

/**
 * Send a single-point preview request (for mask preview before commit).
 */
export async function requestPreview({ pt, currentExample, abortController }) {
  if (abortController.current) abortController.current.abort();
  abortController.current = new AbortController();

  const res = await api.post(
    "/preview",
    {
      image_name: currentExample?.image_name,
      points: [{ ...pt, label: 1 }],
    },
    { signal: abortController.current.signal }
  );

  return res.data;
}

/**
 * Send a multi-point preview request (for mask preview from multiple points).
 */
export async function requestPreviewPoints({
  pts,
  currentExample,
  abortController,
  setPageStatus,
}) {
  setPageStatus && setPageStatus("Getting Mask");

  if (abortController.current) abortController.current.abort();
  abortController.current = new AbortController();

  const res = await api.post(
    "/preview",
    {
      image_name: currentExample?.image_name,
      points: pts.map((p) => ({ ...p, label: 1 })),
    },
    { signal: abortController.current.signal }
  );

  setPageStatus && setPageStatus("Ready");
  return res.data;
}

/**
 * Handles onMouseMove logic for mask previews
 */
export function handleMouseMoveAction({
  e,
  currentExample,
  pageStatus,
  naturalSize,
  displaySize,
  imgRef,
  hoverTimer,
  isShiftDown,
  clickPoints,
  setPageStatus,
  setPreviewMask,
  setHoverPoint,
  setPreviewFromThumbnail,
  requestPreview,
  requestPreviewPoints,
  abortController,
  HOVER_DELAY_MS,
}) {
  // --- Safety checks ---
  if (
    !currentExample ||
    pageStatus !== "Ready" ||
    !naturalSize ||
    !displaySize
  ) {
    return;
  }

  const { imgX, imgY } = getCoords(e, imgRef, naturalSize, displaySize);

  // --- Out of bounds ---
  if (imgX < 0 || imgY < 0) {
    setPreviewMask(null);
    setHoverPoint(null);
    setPreviewFromThumbnail(false);
    if (hoverTimer.current) {
      clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    return;
  }

  // --- SHIFT + hover: multi-point preview ---
  if (isShiftDown) {
    setHoverPoint({ x: imgX, y: imgY });
    if (hoverTimer.current) clearTimeout(hoverTimer.current);

    hoverTimer.current = setTimeout(async () => {
      try {
        const pts = [...clickPoints, { x: imgX, y: imgY }];
        setPageStatus("Getting Preview");
        document.body.style.cursor = "wait";

        const data = await requestPreviewPoints({
          pts,
          currentExample,
          abortController,
          setPageStatus,
        });

        if (data?.counts && data?.size) {
          const b64 = await cocoMaskToPngBase64(data);
          const tinted = await tintMaskSync(b64, "preview");
          setPreviewMask(tinted);
        }
      } catch (error) {
        if (!axios.isCancel(error))
          console.error("Shift-hover preview failed:", error);
      } finally {
        setPageStatus("Ready");
        document.body.style.cursor = "default";
      }
    }, HOVER_DELAY_MS);

    return;
  }

  // --- Normal hover preview ---
  if (hoverTimer.current) clearTimeout(hoverTimer.current);

  hoverTimer.current = setTimeout(async () => {
    try {
      const start = performance.now();
      document.body.style.cursor = "wait";
      setPageStatus("Getting Preview");

      const data = await requestPreview({
        pt: { x: imgX, y: imgY },
        currentExample,
        abortController,
      });

      if (data?.counts && data?.size) {
        const b64 = await cocoMaskToPngBase64(data);
        const tinted = await tintMaskSync(b64, "preview");
        setPreviewMask(tinted);

        console.log(
          `Preview process took ${(performance.now() - start).toFixed(2)} ms`
        );
      }
    } catch (error) {
      if (!axios.isCancel(error))
        console.error("Preview request failed:", error);
    } finally {
      setPageStatus("Ready");
      document.body.style.cursor = "default";
    }
  }, HOVER_DELAY_MS);
}

// src/utils/actionUtils.js

/**
 * Handles mouse leave behavior for clearing mask previews
 */
export function handleMouseLeaveAction({
  setPreviewMask,
  setHoverPoint,
  setPreviewFromThumbnail,
  hoverTimer,
}) {
  setPreviewMask(null);
  setHoverPoint(null);
  setPreviewFromThumbnail(false);

  if (hoverTimer.current) {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  }
}

/**
 * Handles image click behavior for committing or previewing masks.
 */
export async function handleImageClickAction({
  e,
  currentExample,
  naturalSize,
  displaySize,
  imgRef,
  isShiftDown,
  clickPoints,
  setClickPoints,
  setPageStatus,
  requestCommit,
  requestPreviewPoints,
  abortController,
  setSelectedMasks,
  setTempMask,
  selectedChunkId,
  CLICK_MASK_DISPLAY_MS,
}) {
  // --- validation ---
  if (!currentExample || !naturalSize || !displaySize) return;

  const { imgX, imgY } = getCoords(e, imgRef, naturalSize, displaySize);
  if (imgX < 0 || imgY < 0) return;

  // 🟡 SHIFT key: multi-point preview mode
  if (isShiftDown) {
    const newPoints = [...clickPoints, { x: imgX, y: imgY }];
    setClickPoints(newPoints);

    try {
      document.body.style.cursor = "wait";

      const data = await requestPreviewPoints({
        pts: newPoints,
        currentExample,
        abortController,
        setPageStatus,
      });

      if (data?.counts && data?.size) {
        const b64 = await cocoMaskToPngBase64(data);
        const tinted = await tintMaskSync(b64, "preview");
        setTempMask(tinted);
      }
    } catch (err) {
      if (!axios.isCancel(err))
        console.error("Multi-point preview failed:", err);
    } finally {
      document.body.style.cursor = "default";
    }

    return;
  }

  // 🟢 Normal click: commit a new mask
  try {
    setPageStatus("Getting Mask");
    document.body.style.cursor = "wait";

    const data = await requestCommit({
      pt: { x: imgX, y: imgY },
      currentExample,
      abortController,
    });

    if (data?.counts && data?.size) {
      const maskData = await cocoMaskToPngBase64(data);
      const maskName = randomMaskName();
      const tinted = await tintMaskSync(maskData, maskName);

      const newMask = {
        name: maskName,
        data: maskData,
      };

      // Save to backend
      await api.post("/save_mask", {
        query_id: currentExample.query_id,
        image_name: currentExample.image_name,
        mask_name: newMask.name,
        mask_data: data,
        points: [{ x: imgX, y: imgY }],
        user_id: selectedChunkId,
      });

      // Update UI
      setSelectedMasks((prev) => [...prev, newMask]);
      setTempMask(tinted);

      // Clear temporary overlay after delay
      setTimeout(() => setTempMask(null), CLICK_MASK_DISPLAY_MS);
    }
  } catch (error) {
    if (!axios.isCancel(error)) {
      console.error("Click request failed:", error);
    }
  } finally {
    setPageStatus("Ready");
    document.body.style.cursor = "default";
  }
}

/**
 * Sets up keyboard listeners for labeling actions.
 */
export function setupKeyboardActions({
  pageStatus,
  currentExample,
  handleFinish,
  handleSkip,
  navigateExample,
}) {
  const handleKeyDown = (e) => {
    // Skip input and select fields
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement
    )
      return;
    if (pageStatus !== "Ready") return;

    const key = e.key.toLowerCase();

    // --- Space / Enter: finish labeling current example ---
    if (
      key === "enter" ||
      key === " " ||
      key === "1" ||
      key === "arrowup"
    ) {
      e.preventDefault();
      if (currentExample && handleFinish) {
        handleFinish();
      }
    }
    // --- S: skip current example ---
    if (key === "s" || key === "2" || key === "r" || key === "0" || key === "arrowdown") {
      e.preventDefault();
      if (currentExample && handleSkip) {
        handleSkip();
      }
    }
    if (key === "arrowright") {
      e.preventDefault();
      navigateExample("next");
      return;
    }

    // --- ArrowLeft: go to previous example ---
    if (key === "arrowleft") {
      e.preventDefault();
      navigateExample("prev");
      return;
    }
  };

  // ✅ Attach listeners
  window.addEventListener("keydown", handleKeyDown);

  // ✅ Return cleanup function
  return () => {
    window.removeEventListener("keydown", handleKeyDown);
  };
}

export function setupSupKeyboardActions({
  pageStatus,
  currentExample,
  handleReject,
  handleApprove, // ✅ Add this
  navigateExample,
  handleRandom,
}) {
  const handleKeyDown = (e) => {
    // Skip input and select fields
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement
    )
      return;
    if (pageStatus !== "Ready") return;

    const key = e.key.toLowerCase();

    if (key === "enter" || key === "arrowup") {
      e.preventDefault();
      if (currentExample) {
        handleApprove();
      }
    }
    if (key === "arrowdown") {
      e.preventDefault();
      if (currentExample) {
        handleReject();
      }
    }
    if (key === "0") {
      e.preventDefault();
      if (currentExample) {
        handleRandom();
      }
    }
    if (key === "arrowright") {
      e.preventDefault();
      navigateExample("next");
      return;
    }

    // --- ArrowLeft: go to previous example ---
    if (key === "arrowleft") {
      e.preventDefault();
      navigateExample("prev");
      return;
    }
  };

  // ✅ Attach listeners
  window.addEventListener("keydown", handleKeyDown);

  // ✅ Return cleanup function
  return () => {
    window.removeEventListener("keydown", handleKeyDown);
  };
}

/**
 * Handles mask tinting updates when masks or visibility change.
 * Returns a cleanup function to cancel tinting if unmounted.
 */
export function handleTintedMasksEffect({
  viewMasks,
  selectedMasks,
  setTintedMasks,
}) {
  if (!viewMasks || selectedMasks.length === 0) {
    setTintedMasks([]);
    return () => {};
  }

  let isCancelled = false;

  Promise.all(
    selectedMasks.map((mask) =>
      tintMaskSync(mask.data, mask.name, mask.user_id)
    )
  ).then((tinted) => {
    if (!isCancelled) {
      setTintedMasks(tinted);
    }
  });

  return () => {
    isCancelled = true;
  };
}

export function handlePreloadImages({
  currentId,
  filterData,
  preloadCount = 5,
}) {
  for (let i = 1; i <= preloadCount; i++) {
    const nextExample = filterData[currentId + i];
    if (nextExample?.image_name) {
      const img = new Image();
      img.src = `/images/${nextExample.image_name}`;
    }
  }
}

export async function handleApproveAction({
  currentExample,
  selectedChunkId,
  batchId,
  setPageStatus,
  setMetadata,
  navigateExample,
}) {
  if (!currentExample) return;
  console.log(currentExample);
  setPageStatus("Approving...");

  try {
    await api.post("/review/edit_status", {
      query_id: currentExample.query_id,
      user_id: selectedChunkId,
      status: "accepted",
    });

    // Update metadata
    setMetadata((prev) =>
      prev.map((item) =>
        item.query_id === currentExample.query_id
          ? { ...item, review_status: "accepted" }
          : item
      )
    );

    // Navigate to next
    navigateExample("next");
  } catch (err) {
    console.error("Approve failed:", err);
    alert("Failed to approve. Please try again.");
  } finally {
    setPageStatus("Ready");
  }
}

/**
 * Handle reject action for review
 */
export async function handleRejectAction({
  currentExample,
  selectedChunkId,
  batchId,
  setPageStatus,
  setMetadata,
  navigateExample,
}) {
  if (!currentExample) return;

  setPageStatus("Rejecting...");

  try {
    await api.post("/review/edit_status", {
      query_id: currentExample.query_id,
      user_id: selectedChunkId,
      status: "rejected",
    });

    // Update metadata
    setMetadata((prev) =>
      prev.map((item) =>
        item.query_id === currentExample.query_id
          ? { ...item, review_status: "rejected" }
          : item
      )
    );

    // Navigate to next
    navigateExample("next");
  } catch (err) {
    console.error("Reject failed:", err);
    alert("Failed to reject. Please try again.");
  } finally {
    setPageStatus("Ready");
  }
}

export async function handleSupApproveAction({
  currentExample,
  selectedChunkId,
  setPageStatus,
  setMetadata,
  navigateExample,
}) {
  if (!currentExample) return;
  console.log(currentExample);
  setPageStatus("Approving...");

  try {
    await api.post("/supervisor/edit_status", {
      query_id: currentExample.query_id,
      user_id: selectedChunkId,
      status: "accepted",
    });

    // Update metadata
    setMetadata((prev) =>
      prev.map((item) =>
        item.query_id === currentExample.query_id
          ? { ...item, review_status: "accepted" }
          : item
      )
    );

    // Navigate to next
    navigateExample("next");
  } catch (err) {
    console.error("Approve failed:", err);
    alert("Failed to approve. Please try again.");
  } finally {
    setPageStatus("Ready");
  }
}

/**
 * Handle reject action for review
 */
export async function handleSupRejectAction({
  currentExample,
  selectedChunkId,
  setPageStatus,
  setMetadata,
  navigateExample,
}) {
  if (!currentExample) return;

  setPageStatus("Rejecting...");

  try {
    await api.post("/supervisor/edit_status", {
      query_id: currentExample.query_id,
      user_id: selectedChunkId,
      status: "rejected",
    });

    // Update metadata
    setMetadata((prev) =>
      prev.map((item) =>
        item.query_id === currentExample.query_id
          ? { ...item, review_status: "rejected" }
          : item
      )
    );

    // Navigate to next
    navigateExample("next");
  } catch (err) {
    console.error("Reject failed:", err);
    alert("Failed to reject. Please try again.");
  } finally {
    setPageStatus("Ready");
  }
}

/** Dual-labeler review: accept_both | reject_both | accept_labeler (+ preferredLabelerId) */
export async function handleSupDualReviewAction({
  currentExample,
  selectedChunkId,
  setPageStatus,
  setMetadata,
  navigateExample,
  decision,
  preferredLabelerId,
}) {
  if (!currentExample) return;
  setPageStatus("Saving review...");

  let status = "accepted";
  const body = {
    query_id: currentExample.query_id,
    user_id: selectedChunkId,
    status,
  };

  if (decision === "accept_both") {
    body.status = "accepted_both";
  } else if (decision === "reject_both") {
    body.status = "rejected_both";
  } else if (decision === "accept_labeler") {
    body.status = "accepted_labeler";
    body.preferred_labeler_id = Number(preferredLabelerId);
  } else {
    setPageStatus("Ready");
    return;
  }

  try {
    const res = await api.post("/supervisor/edit_status", body);
    const nextStatus = res.data?.status ?? body.status;
    setMetadata((prev) =>
      prev.map((item) =>
        item.query_id === currentExample.query_id
          ? { ...item, review_status: nextStatus }
          : item
      )
    );
    navigateExample("next");
  } catch (err) {
    console.error("Review save failed:", err);
    alert("Failed to save review.");
  } finally {
    setPageStatus("Ready");
  }
}

/**
 * Auto-save comment to database
 */
export async function saveCommentAction({
  comment,
  currentExample,
  selectedChunkId,
}) {
  if (!currentExample?.query_id) return;

  try {
    console.log({
      query_id: currentExample.query_id,
      comment: comment,
      user_id: selectedChunkId,
    });
    await api.post("/review/edit_comment", {
      query_id: currentExample.query_id,
      comment: comment,
      user_id: selectedChunkId,
    });
  } catch (err) {
    console.error("Failed to save comment:", err);
  }
}

export async function saveSupCommentAction({
  comment,
  currentExample,
  selectedChunkId,
}) {
  if (!currentExample?.query_id) return;

  try {
    console.log({
      query_id: currentExample.query_id,
      comment: comment,
      user_id: selectedChunkId,
    });
    await api.post("/supervisor/edit_comment", {
      query_id: currentExample.query_id,
      comment: comment,
      user_id: selectedChunkId,
    });
  } catch (err) {
    console.error("Failed to save comment:", err);
  }
}
