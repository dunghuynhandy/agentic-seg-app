import React, { useEffect, useState, useCallback, useRef } from "react";
import { useParams } from "react-router-dom";
import api from "../api";
import { saveProgressCache, loadProgressCache } from "../utils/cacheUtils";
import { labelingfilterProgressFunc } from "../utils/filter";
import {
  countPorgressStatuses,
  countReviewStatusesForLabeler,
} from "../utils/statusUtils";

import {
  setupKeyboardActions,
  handlePreloadImages,
  handleFinishAction,
  handleSkipAction,
} from "../utils/actionUtils";
import { handleBoxDelete, clearAllBoxes } from "../utils/boxUtils";
import ImageCanvas from "../components/ImageCanvas";
import ControlPanel from "../components/ControlPanel";
import "./Labeling.css";

export default function SegLabeling() {
  const { batch_id: batchId } = useParams();
  const [metadata, setMetadata] = useState([]);
  const [selectedChunkId, setChunkId] = useState(null);

  const [pageStatus, setPageStatus] = useState("Begining");
  const [currentId, setCurrentId] = useState(0);
  const [selectedTaskStatus, setSelectedTaskStatus] = useState("all");
  const [inputId, setInputId] = useState(currentId);
  const [batch_id, setBatchId] = useState(null);
  const [selectedReviewStatus, setSelectedReviewStatus] = useState("all");

  // Box drawing state; boxesByQueryId is filled from batch metadata so we don't fetch per item
  const [boxesByQueryId, setBoxesByQueryId] = useState({});
  const [boxes, setBoxes] = useState([]);
  const [drawingBox, setDrawingBox] = useState(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [selectedBoxName, setSelectedBoxName] = useState(null);
  const [hoveredBoxName, setHoveredBoxName] = useState(null);

  // Dedupe: avoid double request when React Strict Mode double-invokes the effect
  const metadataFetchBatchRef = useRef(null);
  const currentBatchIdRef = useRef(null);

  // Fetch metadata once per batch (not when status filter changes — we filter client-side)
  useEffect(() => {
    if (!batchId) return;
    if (metadataFetchBatchRef.current === batchId) return;
    metadataFetchBatchRef.current = batchId;
    currentBatchIdRef.current = batchId;
    setPageStatus("Loading Metadata");
    const thisBatchId = batchId;
    api
      .get(`/labeling/get_metadata/${batchId}`)
      .then((res) => {
        // Only apply if this batch is still active (handles Strict Mode + navigation)
        if (currentBatchIdRef.current !== thisBatchId) return;
        setMetadata(res.data.metadata);
        setChunkId(res.data.user);
        setBatchId(res.data.batch);
        setBoxesByQueryId(res.data.boxes_by_query ?? {});
        const cached = loadProgressCache(thisBatchId, selectedTaskStatus);
        setCurrentId(cached.currentId ?? 0);
      })
      .catch((err) => {
        if (currentBatchIdRef.current === thisBatchId) console.error("Failed to fetch metadata:", err);
      })
      .finally(() => {
        if (currentBatchIdRef.current === thisBatchId) metadataFetchBatchRef.current = null;
        setPageStatus("Ready");
      });
  }, [batchId]);

  // When status filter changes, restore cached current index for that filter
  useEffect(() => {
    if (!batchId || !metadata?.length) return;
    const cached = loadProgressCache(batchId, selectedTaskStatus);
    setCurrentId((prev) => (cached.currentId != null ? cached.currentId : prev));
  }, [batchId, selectedTaskStatus]);

  const filterData = labelingfilterProgressFunc(
    metadata,
    selectedTaskStatus,
    selectedReviewStatus,
    selectedChunkId
  );
  const progress = countPorgressStatuses(filterData);
  const reviewProgress = countReviewStatusesForLabeler(
    filterData,
    selectedChunkId
  );
  const navigateExample = (direction) => {
    if (direction === "next") {
      setCurrentId((prev) => (prev + 1 < filterData.length ? prev + 1 : prev));
    } else if (direction === "prev") {
      setCurrentId((prev) => (prev - 1 >= 0 ? prev - 1 : prev));
    }
  };

  const currentExample = filterData[currentId] || {};

  // Use cached boxes when switching item (no per-item fetch)
  useEffect(() => {
    setSelectedBoxName(null);
    const queryId = currentExample?.query_id;
    if (queryId == null) {
      setBoxes([]);
      return;
    }
    const key = String(queryId);
    const list = boxesByQueryId[key] ?? [];
    setBoxes(Array.isArray(list) ? list : []);
  }, [currentExample?.query_id, boxesByQueryId]);

  // Single setter that updates both boxes and boxesByQueryId so add/delete stay in sync with cache
  const setBoxesAndCache = useCallback(
    (update) => {
      const qid = currentExample?.query_id;
      setBoxes(update);
      if (qid != null) {
        setBoxesByQueryId((prev) => {
          const key = String(qid);
          const current = prev[key] ?? [];
          const nextBoxes = typeof update === "function" ? update(current) : update;
          return { ...prev, [key]: nextBoxes };
        });
      }
    },
    [currentExample?.query_id]
  );

  useEffect(() => {
    handlePreloadImages({ currentId, filterData });
  }, [currentId, filterData]);

  const handleDeleteBox = useCallback(
    async (box) => {
      if (!currentExample?.query_id || !box?.name) return;
      await handleBoxDelete({
        currentExample,
        box,
        userId: selectedChunkId,
        setBoxes: setBoxesAndCache,
        setSelectedBoxName,
      });
    },
    [currentExample, selectedChunkId, setBoxesAndCache, setSelectedBoxName]
  );

  const handleClearAllBoxes = useCallback(async () => {
    if (!currentExample?.query_id || !boxes?.length) return;
    await clearAllBoxes({
      currentExample,
      boxes,
      userId: selectedChunkId,
      setBoxes: setBoxesAndCache,
      setSelectedBoxName,
    });
  }, [currentExample, selectedChunkId, boxes, setBoxesAndCache]);

  const handleFinish = useCallback(() => {
    handleFinishAction({
      currentExample,
      selectedTaskStatus,
      currentId,
      filterData,
      selectedChunkId,
      batchId,
      setPageStatus,
      setMetadata,
      setCurrentId,
    });
  }, [
    currentExample,
    selectedTaskStatus,
    currentId,
    filterData,
    selectedChunkId,
    batchId,
    setPageStatus,
    setMetadata,
    setCurrentId,
  ]);

  const handleSkip = useCallback(() => {
    handleSkipAction({
      currentExample,
      selectedTaskStatus,
      currentId,
      filterData,
      selectedChunkId,
      batchId,
      setPageStatus,
      setMetadata,
      setCurrentId,
    });
  }, [
    currentExample,
    selectedTaskStatus,
    currentId,
    filterData,
    selectedChunkId,
    batchId,
    setPageStatus,
    setMetadata,
    setCurrentId,
  ]);

  useEffect(() => {
    const cleanup = setupKeyboardActions({
      pageStatus,
      currentExample,
      handleFinish,
      handleSkip,
      navigateExample,
    });
    return cleanup;
  }, [pageStatus, currentExample, handleFinish, handleSkip]);
  console.log(currentExample)
  return (
    <div className="labeling-page">
      <div className="row">
        <div className="col-8 labeling-page__main">
          {selectedChunkId === null ? (
            <></>
          ) : (
            <div className="position-relative">
              {/* Spinner Overlay */}
              {pageStatus !== "Ready" &&
                pageStatus !== "Getting Preview" && (
                  <div
                    className="position-absolute top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center labeling-page__overlay"
                    style={{ zIndex: 10 }}
                  >
                    <div className="text-center">
                      <h4 className="mb-3 text-light">{pageStatus}</h4>
                      <div
                        className="spinner-border text-primary"
                        role="status"
                        style={{ width: "2.5rem", height: "2.5rem" }}
                      ></div>
                    </div>
                  </div>
                )}

              {/* Content */}
              <div className={`${pageStatus !== "Ready" ? "opacity-50" : ""}`}>
                <div className="col-12 d-flex justify-content-center">
                  <ImageCanvas
                    currentExample={currentExample}
                    pageStatus={pageStatus}
                    boxes={boxes}
                    setBoxes={setBoxesAndCache}
                    drawingBox={drawingBox}
                    setDrawingBox={setDrawingBox}
                    isDrawing={isDrawing}
                    setIsDrawing={setIsDrawing}
                    selectedChunkId={selectedChunkId}
                    selectedBoxName={selectedBoxName}
                    setSelectedBoxName={setSelectedBoxName}
                    hoveredBoxName={hoveredBoxName}
                    setHoveredBoxName={setHoveredBoxName}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="col-4 position-relative">
          <ControlPanel
            currentId={currentId}
            filterData={filterData}
            progress={progress}
            reviewProgress={reviewProgress}
            currentExample={currentExample}
            selectedTaskStatus={selectedTaskStatus}
            setSelectedTaskStatus={setSelectedTaskStatus}
            batchId={batchId}
            setCurrentId={setCurrentId}
            inputId={inputId}
            setInputId={setInputId}
            pageStatus={pageStatus}
            navigateExample={navigateExample}
            batch_id={batch_id}
            selectedReviewStatus={selectedReviewStatus}
            setSelectedReviewStatus={setSelectedReviewStatus}
            boxes={boxes}
            selectedBoxName={selectedBoxName}
            setSelectedBoxName={setSelectedBoxName}
            onDeleteBox={handleDeleteBox}
            onClearAllBoxes={handleClearAllBoxes}
            onHoverBox={setHoveredBoxName}
            onAccept={handleFinish}
            onReject={handleSkip}
            selectedChunkId={selectedChunkId}
          />
        </div>
      </div>
    </div>
  );
}
