import { labelerOwnReviewOutcome } from "./statusUtils";

export function filterProgressFunc(metadata, selectedTaskStatus) {
  let filtered = metadata;
  if (selectedTaskStatus !== "all") {
    filtered = metadata.filter((item) => {
      const st = item.status ?? "undone";
      return st === selectedTaskStatus;
    });
  }
  return filtered;
}

export function labelingfilterProgressFunc(
  metadata,
  selectedTaskStatus,
  selectedReviewStatus,
  viewerUserId
) {
  let filtered = metadata;

  // 1️⃣ Filter by task status
  if (selectedTaskStatus !== "all") {
    filtered = filtered.filter((item) => {
      const st = item.status ?? "undone";
      return st === selectedTaskStatus;
    });
  }

  // 2️⃣ Filter by review status (labeler-centric when viewerUserId is set)
  if (selectedReviewStatus !== "all") {
    filtered = filtered.filter((item) => {
      const rv = item.review_status ?? "unreviewed";
      if (viewerUserId != null && String(viewerUserId).trim() !== "") {
        const mine = labelerOwnReviewOutcome(rv, viewerUserId);
        if (selectedReviewStatus === "accepted") return mine === "accepted";
        if (selectedReviewStatus === "rejected") return mine === "rejected";
        if (selectedReviewStatus === "unreviewed") return mine === "unreviewed";
        return false;
      }
      if (rv === selectedReviewStatus) return true;
      if (selectedReviewStatus === "accepted") {
        return (
          rv === "accepted_both" ||
          (typeof rv === "string" && rv.startsWith("accepted_labeler"))
        );
      }
      if (selectedReviewStatus === "rejected") {
        return rv === "rejected_both";
      }
      return false;
    });
  }

  return filtered;
}
