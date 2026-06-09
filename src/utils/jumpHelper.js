import { saveProgressCache } from "./cacheUtils";

/**
 * Jump to the next unprocessed example.
 * Works only when selectedTaskStatus === "all".
 */
export function jumpToUnprocessed({
  selectedTaskStatus,
  filterData,
  batchId,
  setCurrentId,
}) {
  if (selectedTaskStatus !== "all") return; // only works in "all" mode

  const index = filterData.findIndex(
    (item) => !item.status || item.status === "undone"
  );

  if (index >= 0) {
    setCurrentId(index);
    saveProgressCache(selectedTaskStatus, batchId, index);
  } else {
    alert("No unprocessed examples left 🎉");
  }
}

export function jumpToUnreview({
  selectedTaskStatus,
  filterData,
  batchId,
  setCurrentId,
}) {
  console.log(filterData);
  if (selectedTaskStatus !== "all") return; // only works in "all" mode

  const index = filterData.findIndex(
    (item) => !item.review_status || item.review_status === "unreviewed"
  );

  if (index >= 0) {
    setCurrentId(index);
    saveProgressCache(selectedTaskStatus, batchId, index);
  } else {
    alert("No unprocessed examples left 🎉");
  }
}
