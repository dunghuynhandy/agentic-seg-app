import React, { useEffect, useState } from "react";
import api from "../api";

// ── Random password generator ─────────────────────────────────────────────────
const CHARS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789@#$!";
function randomPw(len = 12) {
  return Array.from({ length: len }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");
}

// ── Small button ──────────────────────────────────────────────────────────────
function Btn({ variant = "default", children, onClick, disabled, style = {} }) {
  const base = {
    border: "none", borderRadius: 6, fontSize: "0.74rem", fontWeight: 600,
    cursor: disabled ? "default" : "pointer", padding: "4px 10px",
    opacity: disabled ? 0.4 : 1, transition: "background .12s",
  };
  const themes = {
    save:    { background: "#2563eb", color: "#fff" },
    cancel:  { background: "#1e293b", color: "#64748b" },
    edit:    { background: "#1e293b", color: "#94a3b8" },
    reveal:  { background: "rgba(251,191,36,.12)", color: "#fbbf24", border: "1px solid rgba(251,191,36,.2)" },
    random:  { background: "rgba(168,85,247,.14)", color: "#c084fc", border: "1px solid rgba(168,85,247,.25)" },
    randall: { background: "rgba(168,85,247,.22)", color: "#d8b4fe", border: "1px solid rgba(168,85,247,.4)", fontWeight: 700 },
    default: { background: "#1e293b", color: "#94a3b8" },
  };
  return (
    <button onClick={onClick} disabled={disabled} style={{ ...base, ...themes[variant], ...style }}>
      {children}
    </button>
  );
}

// ── Worker table ──────────────────────────────────────────────────────────────
function WorkerTable({ workers, setWorkers, title }) {
  const [editing, setEditing]   = useState(null);
  const [newPw, setNewPw]       = useState("");
  const [saving, setSaving]     = useState(false);
  const [msg, setMsg]           = useState(null);
  const [showAll, setShowAll]   = useState(false);
  const [revealed, setRevealed] = useState({});

  const show = (id) => revealed[id] ?? showAll;

  const toggleAll  = () => {
    const next = !showAll;
    setShowAll(next);
    const m = {}; workers.forEach(w => { m[w.user_id] = next; });
    setRevealed(m);
  };
  const toggleOne = (id) => setRevealed(p => ({ ...p, [id]: !(p[id] ?? showAll) }));

  const startEdit  = (id) => { setEditing(id); setNewPw(""); setMsg(null); };
  const cancelEdit = ()   => { setEditing(null); setNewPw(""); };

  const applyPassword = async (userId, pw) => {
    if (!pw.trim()) return;
    setSaving(true); setMsg(null);
    try {
      await api.post("/save_password", { user_id: userId, new_password: pw.trim() });
      setWorkers(prev => prev.map(w => w.user_id === userId ? { ...w, password_hash: pw.trim() } : w));
      setEditing(null); setNewPw("");
      setMsg({ text: `Updated ${userId}.`, ok: true });
    } catch (e) {
      setMsg({ text: e?.response?.data?.detail || "Failed.", ok: false });
    } finally { setSaving(false); }
  };

  const randomOne = (userId) => {
    const pw = randomPw();
    applyPassword(userId, pw);
  };

  const randomAll = async () => {
    setSaving(true); setMsg(null);
    const errors = [];
    for (const w of workers) {
      const pw = randomPw();
      try {
        await api.post("/save_password", { user_id: w.user_id, new_password: pw });
        setWorkers(prev => prev.map(u => u.user_id === w.user_id ? { ...u, password_hash: pw } : u));
      } catch { errors.push(w.user_id); }
    }
    setSaving(false);
    setMsg(errors.length
      ? { text: `Failed for: ${errors.join(", ")}`, ok: false }
      : { text: `All ${workers.length} passwords randomised.`, ok: true }
    );
  };

  return (
    <div style={{ marginBottom: 40 }}>
      {/* Section header */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
        <span style={{ fontSize: "0.78rem", fontWeight: 700, color: "#64748b",
          textTransform: "uppercase", letterSpacing: ".08em" }}>{title}</span>
        <span style={{ background: "#1e293b", color: "#64748b", borderRadius: 999,
          padding: "0 8px", fontSize: "0.7rem" }}>{workers.length}</span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          <Btn variant="reveal" onClick={toggleAll}>{showAll ? "Hide all" : "Show all"}</Btn>
          <Btn variant="randall" onClick={randomAll} disabled={saving}>⚡ Random all</Btn>
        </div>
      </div>

      {msg && (
        <div style={{
          padding: "8px 14px", borderRadius: 7, fontSize: "0.82rem", marginBottom: 10,
          background: msg.ok ? "rgba(74,222,128,.1)"  : "rgba(239,68,68,.1)",
          border:     `1px solid ${msg.ok ? "#16a34a" : "#dc2626"}`,
          color:      msg.ok ? "#4ade80" : "#f87171",
        }}>{msg.text}</div>
      )}

      {/* Column headers */}
      <div style={{ display: "grid", gridTemplateColumns: "150px 160px 180px 1fr",
        gap: "0 12px", padding: "4px 14px", marginBottom: 4 }}>
        {["User ID", "Username", "Role", "Password"].map(h => (
          <span key={h} style={{ fontSize: "0.65rem", fontWeight: 700, color: "#475569",
            textTransform: "uppercase", letterSpacing: ".07em" }}>{h}</span>
        ))}
      </div>

      {/* Rows */}
      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        {workers.map(w => {
          const isEditing = editing === w.user_id;
          const isShown   = show(w.user_id);

          return (
            <div key={w.user_id} style={{
              display: "grid", gridTemplateColumns: "150px 160px 180px 1fr",
              gap: "0 12px", alignItems: "center",
              background: "#0d1526", border: "1px solid #1e293b",
              borderRadius: 8, padding: "9px 14px",
            }}>
              <span style={{ fontFamily: "monospace", fontSize: "0.76rem", color: "#475569" }}>
                {w.user_id}
              </span>
              <span style={{ fontWeight: 600, color: "#f1f5f9", fontSize: "0.88rem" }}>
                {w.username}
              </span>
              <span style={{
                display: "inline-block", fontSize: "0.66rem", fontWeight: 700,
                borderRadius: 999, padding: "2px 10px",
                textTransform: "uppercase", letterSpacing: ".05em",
                ...(w.role === "labeler"
                  ? { background: "rgba(59,130,246,.15)", color: "#60a5fa" }
                  : w.role === "reviewer"
                  ? { background: "rgba(250,204,21,.12)", color: "#fbbf24" }
                  : { background: "rgba(168,85,247,.15)", color: "#c084fc" }),
              }}>{w.role}</span>

              {/* Password actions */}
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {isEditing ? (
                  <>
                    <input
                      type="text"
                      placeholder="New password"
                      value={newPw}
                      onChange={e => setNewPw(e.target.value)}
                      onKeyDown={e => e.key === "Enter" && applyPassword(w.user_id, newPw)}
                      autoFocus
                      style={{ background: "#0a1020", border: "1.5px solid #2563eb", borderRadius: 6,
                        color: "#f1f5f9", fontSize: "0.82rem", padding: "4px 10px", outline: "none", width: 150 }}
                    />
                    <Btn variant="save" disabled={saving || !newPw.trim()} onClick={() => applyPassword(w.user_id, newPw)}>Save</Btn>
                    <Btn variant="cancel" onClick={cancelEdit}>Cancel</Btn>
                  </>
                ) : (
                  <>
                    <span style={{
                      fontFamily: "monospace", fontSize: "0.84rem", minWidth: 110,
                      color: isShown ? "#fbbf24" : "#334155",
                      letterSpacing: isShown ? "normal" : ".18em",
                    }}>
                      {isShown ? (w.password_hash || "—") : "••••••••"}
                    </span>
                    <Btn variant="reveal" onClick={() => toggleOne(w.user_id)}>
                      {isShown ? "Hide" : "Show"}
                    </Btn>
                    <Btn variant="edit" onClick={() => startEdit(w.user_id)}>Change</Btn>
                    <Btn variant="random" disabled={saving} onClick={() => randomOne(w.user_id)}>⚡ Random</Btn>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function SegCredential() {
  const [labelers, setLabelers]       = useState([]);
  const [supervisors, setSupervisors] = useState([]);
  const [tab, setTab]                 = useState("labelers"); // "labelers" | "supervisors"

  useEffect(() => {
    api.get("/supervisor/credential").then(r => {
      setLabelers(r.data.labelers || []);
      setSupervisors(r.data.supervisors || []);
    });
  }, []);

  return (
    <div style={{ padding: "32px 40px", minHeight: "100vh", background: "#080f1e", color: "#e2e8f0" }}>
      <h4 style={{ fontSize: "1.6rem", fontWeight: 800, color: "#f8fafc",
        marginBottom: 20, letterSpacing: "-.02em" }}>Credentials</h4>

      {/* Toggle tabs */}
      <div style={{ display: "flex", gap: 6, marginBottom: 24 }}>
        {[
          { key: "labelers",    label: `Labelers`,    count: labelers.length    },
          { key: "supervisors", label: `Supervisors`, count: supervisors.length },
        ].map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            style={{
              border: "1.5px solid", borderRadius: 999,
              padding: "5px 16px", fontSize: "0.82rem", fontWeight: 600,
              cursor: "pointer", transition: "all .15s",
              ...(tab === t.key
                ? { background: "#1e3a5f", borderColor: "#2563eb", color: "#93c5fd" }
                : { background: "transparent", borderColor: "#1e293b", color: "#475569" }),
            }}
          >
            {t.label}
            <span style={{ marginLeft: 6, background: tab === t.key ? "#0d2347" : "#1e293b",
              borderRadius: 999, padding: "0 7px", fontSize: "0.7rem",
              color: tab === t.key ? "#60a5fa" : "#475569" }}>{t.count}</span>
          </button>
        ))}
      </div>

      {tab === "labelers" && (
        <WorkerTable title="Labelers" workers={labelers} setWorkers={setLabelers} />
      )}
      {tab === "supervisors" && (
        <WorkerTable title="Supervisors / Admins" workers={supervisors} setWorkers={setSupervisors} />
      )}
    </div>
  );
}
