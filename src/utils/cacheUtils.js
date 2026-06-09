const CACHE_PREFIX = "segLabelingCache_";

export function loadProgressCache(batchId, selectedTaskStatus) {
  const cacheKey = `${CACHE_PREFIX}_${batchId}_${selectedTaskStatus}`;
  const cache = localStorage.getItem(cacheKey);

  if (!cache) {
    return { taskStatus: selectedTaskStatus, currentId: 0 };
  }

  try {
    const { taskStatus, batch_id, currentId } = JSON.parse(cache);
    console.log(typeof currentId === "number" ? currentId : 0);
    return {
      currentId: typeof currentId === "number" ? currentId : 0,
    };
  } catch (error) {
    console.error("Error parsing cache:", error);
    return { currentId: 0 };
  }
}

export function saveProgressCache(taskStatus, batch_id, currentId) {
  try {
    localStorage.setItem(
      `${CACHE_PREFIX}_${batch_id}_${taskStatus}`,
      JSON.stringify({ taskStatus, batch_id, currentId })
    );
  } catch (err) {
    console.error("Failed to save cache:", err);
  }
}



export function loadReviewProgressCache(batchId, selectedTaskStatus) {
  const cacheKey = `${CACHE_PREFIX}_${batchId}_${selectedTaskStatus}`;
  const cache = localStorage.getItem(cacheKey);

  if (!cache) {
    return { taskStatus: selectedTaskStatus, currentId: 0 };
  }

  try {
    const { taskStatus, batch_id, currentId } = JSON.parse(cache);
    console.log(typeof currentId === "number" ? currentId : 0);
    return {
      currentId: typeof currentId === "number" ? currentId : 0,
    };
  } catch (error) {
    console.error("Error parsing cache:", error);
    return { currentId: 0 };
  }
}
