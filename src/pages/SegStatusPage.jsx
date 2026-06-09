import React, { useEffect, useState } from "react";
import {
  Chart as ChartJS, ArcElement, Tooltip, Legend,
  CategoryScale, LinearScale, PointElement, LineElement,
  Filler, Title,
} from "chart.js";
import { Pie, Line } from "react-chartjs-2";
import api from "../api";

ChartJS.register(
  ArcElement, Tooltip, Legend,
  CategoryScale, LinearScale, PointElement, LineElement,
  Filler, Title,
);

const DARK_OPTS = {
  plugins: {
    legend: { labels: { color: "#94a3b8", font: { size: 12 } } },
    tooltip: { bodyColor: "#f1f5f9", titleColor: "#f1f5f9",
      backgroundColor: "rgba(13,20,36,.95)", borderColor: "#1e293b", borderWidth: 1 },
  },
};

const PIE_OPTS = {
  ...DARK_OPTS,
  maintainAspectRatio: true,
};

const LINE_OPTS = (title) => ({
  ...DARK_OPTS,
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    ...DARK_OPTS.plugins,
    title: { display: true, text: title, color: "#94a3b8", font: { size: 13 } },
  },
  scales: {
    x: { ticks: { color: "#64748b", maxRotation: 45 }, grid: { color: "rgba(30,41,59,.6)" } },
    y: { ticks: { color: "#64748b" }, grid: { color: "rgba(30,41,59,.6)" }, beginAtZero: true },
  },
});

function StatCard({ title, children }) {
  return (
    <div style={{
      background: "#0d1526", border: "1px solid #1e293b", borderRadius: 12,
      padding: 20, display: "flex", flexDirection: "column", gap: 12,
    }}>
      <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "#64748b",
        textTransform: "uppercase", letterSpacing: ".08em" }}>{title}</span>
      {children}
    </div>
  );
}

function AcceptRateBadge({ reviewed, accepted }) {
  if (!reviewed) return null;
  const rate = Math.round((accepted / reviewed) * 100);
  const color = rate >= 80 ? "#4ade80" : rate >= 50 ? "#fbbf24" : "#f87171";
  return (
    <div style={{ textAlign: "center", marginTop: 4 }}>
      <span style={{ fontSize: "1.5rem", fontWeight: 800, color }}>
        {rate}%
      </span>
      <div style={{ fontSize: "0.7rem", color: "#64748b" }}>
        global accept rate ({accepted}/{reviewed} reviewed)
      </div>
    </div>
  );
}

// Fill in missing days in a date range
function fillDays(data, key) {
  if (!data.length) return { labels: [], values: key.reduce((acc, k) => ({ ...acc, [k]: [] }), {}) };
  const map = {};
  data.forEach(d => { map[d.day] = d; });
  const labels = [];
  const values = {};
  key.forEach(k => { values[k] = []; });

  const start = new Date(data[0].day);
  const end   = new Date(data[data.length - 1].day);
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const s = d.toISOString().slice(0, 10);
    labels.push(s.slice(5)); // MM-DD
    const row = map[s];
    key.forEach(k => values[k].push(row ? row[k] : 0));
  }
  return { labels, values };
}

export default function SegStatusPage() {
  const [stats,   setStats]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(null);

  useEffect(() => {
    api.get("/seg_labeling/sup/stats")
      .then(r => setStats(r.data))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return (
    <div style={{ padding: 40, color: "#64748b", minHeight: "100vh",
      background: "#080f1e", display: "flex", alignItems: "center", justifyContent: "center" }}>
      Loading…
    </div>
  );
  if (error) return (
    <div style={{ padding: 40, color: "#f87171", background: "#080f1e", minHeight: "100vh" }}>
      Error: {error}
    </div>
  );

  const { labeling, review, batches, daily_labeling, daily_review } = stats;

  // ── Pie 1: Labeling ────────────────────────────────────────────────────────
  const labelPie = {
    labels: ["Done", "Skip", "Left"],
    datasets: [{
      data: [labeling.done, labeling.skip, labeling.undone],
      backgroundColor: ["#22c55e", "#f59e0b", "#334155"],
      borderColor: ["#16a34a", "#d97706", "#1e293b"],
      borderWidth: 2,
    }],
  };

  // ── Pie 2: Review ──────────────────────────────────────────────────────────
  const notReviewed = (review.total || 0) - (review.reviewed || 0);
  const reviewPie = {
    labels: ["Accepted", "Rejected", "Not reviewed"],
    datasets: [{
      data: [review.accepted, review.rejected, notReviewed],
      backgroundColor: ["#22c55e", "#ef4444", "#334155"],
      borderColor: ["#16a34a", "#dc2626", "#1e293b"],
      borderWidth: 2,
    }],
  };

  // ── Pie 3: Batch submissions ───────────────────────────────────────────────
  const batchPie = {
    labels: ["Not submitted", "Submitted", "Accepted", "Rejected"],
    datasets: [{
      data: [batches.not_submitted, batches.submitted, batches.accepted, batches.rejected],
      backgroundColor: ["#334155", "#2563eb", "#22c55e", "#ef4444"],
      borderColor: ["#1e293b", "#1d4ed8", "#16a34a", "#dc2626"],
      borderWidth: 2,
    }],
  };

  // ── Line 1: Daily labeling ─────────────────────────────────────────────────
  const { labels: dlLabels, values: dlValues } = fillDays(daily_labeling, ["done", "skip", "total"]);
  const labelLine = {
    labels: dlLabels,
    datasets: [
      { label: "Total", data: dlValues.total, borderColor: "#3b82f6", backgroundColor: "rgba(59,130,246,.06)",
        fill: false, tension: 0.35, pointRadius: 3 },
      { label: "Done",  data: dlValues.done,  borderColor: "#22c55e", backgroundColor: "rgba(34,197,94,.12)",
        fill: true, tension: 0.35, pointRadius: 3 },
      { label: "Skip",  data: dlValues.skip,  borderColor: "#f59e0b", backgroundColor: "rgba(245,158,11,.08)",
        fill: true, tension: 0.35, pointRadius: 3 },
    ],
  };

  // ── Line 2: Daily review ───────────────────────────────────────────────────
  const { labels: drLabels, values: drValues } = fillDays(daily_review, ["accepted", "rejected", "total"]);
  const reviewLine = {
    labels: drLabels,
    datasets: [
      { label: "Total",    data: drValues.total,    borderColor: "#3b82f6", backgroundColor: "rgba(59,130,246,.06)",
        fill: false, tension: 0.35, pointRadius: 3 },
      { label: "Accepted", data: drValues.accepted, borderColor: "#22c55e", backgroundColor: "rgba(34,197,94,.12)",
        fill: true, tension: 0.35, pointRadius: 3 },
      { label: "Rejected", data: drValues.rejected, borderColor: "#ef4444", backgroundColor: "rgba(239,68,68,.08)",
        fill: true, tension: 0.35, pointRadius: 3 },
    ],
  };

  return (
    <div style={{ padding: "32px 40px", minHeight: "100vh", background: "#080f1e",
      color: "#e2e8f0", boxSizing: "border-box" }}>
      <h4 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#f8fafc",
        marginBottom: 24, letterSpacing: "-.02em" }}>Status</h4>

      {/* ── Pie charts row ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 16, marginBottom: 20 }}>
        <StatCard title="Labeling">
          <div style={{ maxWidth: 260, margin: "0 auto", width: "100%" }}>
            <Pie data={labelPie} options={PIE_OPTS} />
          </div>
          <div style={{ display: "flex", justifyContent: "center", gap: 16, fontSize: "0.8rem" }}>
            <span style={{ color: "#4ade80" }}>✓ {labeling.done} done</span>
            <span style={{ color: "#fbbf24" }}>⊘ {labeling.skip} skip</span>
            <span style={{ color: "#94a3b8" }}>◌ {labeling.undone} left</span>
          </div>
        </StatCard>

        <StatCard title="Review">
          <div style={{ maxWidth: 260, margin: "0 auto", width: "100%" }}>
            <Pie data={reviewPie} options={PIE_OPTS} />
          </div>
          <AcceptRateBadge reviewed={review.reviewed} accepted={review.accepted} />
        </StatCard>

        <StatCard title="Batch Submissions">
          <div style={{ maxWidth: 260, margin: "0 auto", width: "100%" }}>
            <Pie data={batchPie} options={PIE_OPTS} />
          </div>
          <div style={{ display: "flex", justifyContent: "center", gap: 10, fontSize: "0.75rem", flexWrap: "wrap" }}>
            <span style={{ color: "#94a3b8" }}>◌ {batches.not_submitted} open</span>
            <span style={{ color: "#60a5fa" }}>● {batches.submitted} submitted</span>
            <span style={{ color: "#4ade80" }}>✓ {batches.accepted} accepted</span>
            <span style={{ color: "#f87171" }}>✗ {batches.rejected} rejected</span>
          </div>
        </StatCard>
      </div>

      {/* ── Line charts row ── */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <StatCard title="Daily labeling — last 30 days">
          <div style={{ height: 260 }}>
            {dlLabels.length > 0
              ? <Line data={labelLine} options={LINE_OPTS("Labeling activity")} />
              : <div style={{ color: "#475569", textAlign: "center", paddingTop: 80 }}>No data yet</div>}
          </div>
        </StatCard>

        <StatCard title="Daily review — last 30 days">
          <div style={{ height: 260 }}>
            {drLabels.length > 0
              ? <Line data={reviewLine} options={LINE_OPTS("Review activity")} />
              : <div style={{ color: "#475569", textAlign: "center", paddingTop: 80 }}>No data yet</div>}
          </div>
        </StatCard>
      </div>
    </div>
  );
}
