import React, { useEffect, useState, useCallback } from "react";
import api from "../api";
import { formatFeedbackForCurrentLabeler } from "../utils/supervisorComment";
import "bootstrap/dist/css/bootstrap.min.css";
import "./Feedback.css";

const PER_PAGE = 30;

export default function Feedback() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageStatus, setPageStatus] = useState("idle"); // idle | loading | ready
  const [archiveFilter, setArchiveFilter] = useState("0"); // 0=unarchived, 1=archived, all
  const [queryIdFilter, setQueryIdFilter] = useState("");
  const [batchIdFilter, setBatchIdFilter] = useState("");
  const [userId, setUserId] = useState(null);
  const [authLoaded, setAuthLoaded] = useState(false);

  useEffect(() => {
    api
      .get("/auth/me")
      .then((res) => setUserId(res.data?.user_id ?? null))
      .catch(() => setUserId(null))
      .finally(() => setAuthLoaded(true));
  }, []);

  const fetchFeedback = useCallback(() => {
    setPageStatus("loading");
    const params = new URLSearchParams({
      page: String(page),
      per_page: String(PER_PAGE),
      archive: archiveFilter,
    });
    if (queryIdFilter.trim()) params.set("query_id", queryIdFilter.trim());
    if (batchIdFilter.trim()) params.set("batch_id", batchIdFilter.trim());
    api
      .get(`/get_feedback?${params.toString()}`)
      .then((res) => {
        setItems(res.data.items || []);
        setTotal(Number(res.data.total) || 0);
        setPageStatus("ready");
      })
      .catch((err) => {
        console.error("Failed to fetch feedback:", err);
        setPageStatus("ready");
        setItems([]);
        setTotal(0);
      });
  }, [page, archiveFilter, queryIdFilter, batchIdFilter]);

  useEffect(() => {
    fetchFeedback();
  }, [fetchFeedback]);

  const handleArchiveChange = async (query_id, checked) => {
    try {
      await api.post("/update_archive", {
        query_id,
        archive: checked ? 1 : 0,
      });
      if (archiveFilter === "0" && checked) {
        setItems((prev) => prev.filter((item) => item.query_id !== query_id));
        setTotal((t) => Math.max(0, t - 1));
      } else if (archiveFilter === "1" && !checked) {
        setItems((prev) => prev.filter((item) => item.query_id !== query_id));
        setTotal((t) => Math.max(0, t - 1));
      } else {
        setItems((prev) =>
          prev.map((item) =>
            item.query_id === query_id
              ? { ...item, archive: checked ? 1 : 0 }
              : item
          )
        );
      }
    } catch (err) {
      console.error("Failed to update archive:", err);
    }
  };

  const handleRowClick = (item) => {
    const newArchiveStatus = item.archive === 1 ? 0 : 1;
    setItems((prev) =>
      prev.map((i) =>
        i.query_id === item.query_id ? { ...i, archive: newArchiveStatus } : i
      )
    );
    handleArchiveChange(item.query_id, newArchiveStatus === 1);
    window.open(`/query/${item.query_id}`, "_blank");
  };

  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));
  const canPrev = page > 1;
  const canNext = page < totalPages;

  return (
    <div className="container-fluid py-4">
      <h2 className="fw-bold mb-4">Feedback</h2>

      {/* Filters */}
      <div className="feedback-filters mb-3">
        <div className="row g-2 align-items-end flex-wrap">
          <div className="col-auto">
            <label className="form-label small mb-0">Archive</label>
            <select
              className="form-select form-select-sm"
              value={archiveFilter}
              onChange={(e) => {
                setArchiveFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="0">Unarchived</option>
              <option value="1">Archived</option>
              <option value="all">All</option>
            </select>
          </div>
          <div className="col-auto">
            <label className="form-label small mb-0">Query ID</label>
            <input
              type="text"
              className="form-control form-control-sm"
              placeholder="Filter by query_id"
              value={queryIdFilter}
              onChange={(e) => setQueryIdFilter(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && setPage(1)}
            />
          </div>
          <div className="col-auto">
            <label className="form-label small mb-0">Batch ID</label>
            <input
              type="text"
              className="form-control form-control-sm"
              placeholder="Filter by batch"
              value={batchIdFilter}
              onChange={(e) => setBatchIdFilter(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && setPage(1)}
            />
          </div>
          <div className="col-auto">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setPage(1)}
            >
              Apply
            </button>
          </div>
        </div>
      </div>

      {pageStatus === "loading" && (
        <p className="text-muted mb-2">Loading…</p>
      )}

      <div className="table-responsive">
        <table className="table table-bordered table-hover align-middle">
          <thead className="table-light">
            <tr>
              <th style={{ width: "100px" }}>Query ID</th>
              <th style={{ width: "90px" }}>Batch</th>
              <th style={{ minWidth: "200px" }}>Comment</th>
              <th className="text-center" style={{ width: "80px" }}>Archive</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const isArchived = item.archive === 1;
              return (
                <tr
                  key={item.query_id}
                  className={isArchived ? "text-muted bg-light" : ""}
                  style={{ cursor: "pointer" }}
                  onClick={() => handleRowClick(item)}
                >
                  <td className="text-center fw-semibold">{item.query_id}</td>
                  <td className="text-center">{item.batch}</td>
                  <td>
                    <div
                      className="feedback-comment-cell p-2 border rounded bg-white"
                    >
                      {!authLoaded
                        ? "…"
                        : formatFeedbackForCurrentLabeler(item.comment, userId) ||
                          "(No comment)"}
                    </div>
                  </td>
                  <td
                    className="text-center"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      className="form-check-input"
                      checked={isArchived}
                      onChange={(e) =>
                        handleArchiveChange(item.query_id, e.target.checked)
                      }
                      style={{ transform: "scale(1.2)", cursor: "pointer" }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pageStatus === "ready" && items.length === 0 && (
        <p className="text-muted">No feedback items match the filters.</p>
      )}

      {/* Pagination */}
      {total > 0 && (
        <nav className="d-flex align-items-center justify-content-between flex-wrap gap-2 mt-3">
          <div className="text-muted small">
            Showing {(page - 1) * PER_PAGE + 1}–{Math.min(page * PER_PAGE, total)} of {total}
          </div>
          <ul className="pagination pagination-sm mb-0">
            <li className={`page-item ${!canPrev ? "disabled" : ""}`}>
              <button
                type="button"
                className="page-link"
                onClick={() => canPrev && setPage((p) => p - 1)}
                disabled={!canPrev}
              >
                Previous
              </button>
            </li>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === totalPages || (p >= page - 2 && p <= page + 2))
              .map((p, i, arr) => (
                <React.Fragment key={p}>
                  {i > 0 && arr[i - 1] !== p - 1 && (
                    <li className="page-item disabled"><span className="page-link">…</span></li>
                  )}
                  <li className={`page-item ${p === page ? "active" : ""}`}>
                    <button
                      type="button"
                      className="page-link"
                      onClick={() => setPage(p)}
                    >
                      {p}
                    </button>
                  </li>
                </React.Fragment>
              ))}
            <li className={`page-item ${!canNext ? "disabled" : ""}`}>
              <button
                type="button"
                className="page-link"
                onClick={() => canNext && setPage((p) => p + 1)}
                disabled={!canNext}
              >
                Next
              </button>
            </li>
          </ul>
        </nav>
      )}
    </div>
  );
}
