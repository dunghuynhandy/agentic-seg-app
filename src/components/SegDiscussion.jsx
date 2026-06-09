import React, { useEffect, useRef, useState, useCallback } from "react";
import api from "../api";
import { auth } from "../auth";

const ROLE_COLORS = {
  labeler:    { bg: "#1e3a5f", border: "#2563eb", label: "#60a5fa" },
  reviewer:   { bg: "#2d1b1b", border: "#dc2626", label: "#f87171" },
  supervisor: { bg: "#2a1b3d", border: "#7c3aed", label: "#c084fc" },
  admin:      { bg: "#2a1b3d", border: "#7c3aed", label: "#c084fc" },
  boss:       { bg: "#2a1b3d", border: "#7c3aed", label: "#c084fc" },
};

function roleStyle(role) {
  return ROLE_COLORS[role] || { bg: "#1e293b", border: "#334155", label: "#94a3b8" };
}

function formatTime(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    month: "short", day: "numeric",
    hour: "2-digit", minute: "2-digit",
    hour12: false,
  });
}

export default function SegDiscussion({ queryId }) {
  const [open, setOpen]         = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft]       = useState("");
  const [sending, setSending]   = useState(false);
  const [unread, setUnread]     = useState(0);
  const bottomRef = useRef(null);
  const myUsername = auth.getUsername?.() || auth.getRole?.() || "me";

  // Fetch on open or queryId change
  useEffect(() => {
    if (!queryId) { setMessages([]); setUnread(0); return; }
    api.get(`/seg_labeling/discussion/${queryId}`)
      .then(r => {
        setMessages(r.data.messages || []);
        if (!open) setUnread(r.data.messages?.length ?? 0);
      })
      .catch(() => {});
  }, [queryId, open]);

  // Scroll to bottom when open
  useEffect(() => {
    if (open) {
      setUnread(0);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  }, [open, messages.length]);

  const send = useCallback(async () => {
    if (!draft.trim() || !queryId || sending) return;
    setSending(true);
    try {
      const res = await api.post("/seg_labeling/discussion", {
        query_id: queryId,
        message:  draft.trim(),
      });
      setMessages(prev => [...prev, res.data.message]);
      setDraft("");
    } catch (err) {
      console.error("Failed to send message:", err);
    } finally {
      setSending(false);
    }
  }, [draft, queryId, sending]);

  const onKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  };

  return (
    <div style={{ borderTop: "1px solid #1e293b", flexShrink: 0 }}>
      {/* Toggle button */}
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 8,
          padding: "8px 14px", background: open ? "#0f1f36" : "transparent",
          border: "none", cursor: "pointer", textAlign: "left",
          borderBottom: open ? "1px solid #1e293b" : "none",
          transition: "background .12s",
        }}
      >
        <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "#94a3b8",
          textTransform: "uppercase", letterSpacing: ".07em", flex: 1 }}>
          💬 Discussion
        </span>
        {!open && unread > 0 && (
          <span style={{ background: "#2563eb", color: "#fff", borderRadius: 999,
            padding: "1px 7px", fontSize: "0.68rem", fontWeight: 700 }}>
            {unread}
          </span>
        )}
        {messages.length > 0 && (
          <span style={{ fontSize: "0.68rem", color: "#475569" }}>{messages.length} msg</span>
        )}
        <span style={{ color: "#64748b", fontSize: "0.8rem" }}>{open ? "▲" : "▼"}</span>
      </button>

      {/* Chat panel */}
      {open && (
        <div style={{ display: "flex", flexDirection: "column", maxHeight: 280 }}>
          {/* Messages */}
          <div style={{ flex: 1, overflowY: "auto", padding: "8px 10px",
            display: "flex", flexDirection: "column", gap: 6,
            scrollbarWidth: "thin", scrollbarColor: "#334155 transparent" }}>
            {messages.length === 0 && (
              <div style={{ textAlign: "center", color: "#475569", fontSize: "0.78rem", padding: "16px 0" }}>
                No messages yet. Start the conversation.
              </div>
            )}
            {messages.map(m => {
              const isMine = m.username === myUsername;
              const s = roleStyle(m.role);
              return (
                <div key={m.id} style={{
                  alignSelf: isMine ? "flex-end" : "flex-start",
                  maxWidth: "85%",
                }}>
                  {!isMine && (
                    <div style={{ fontSize: "0.65rem", color: s.label, marginBottom: 2,
                      fontWeight: 700, letterSpacing: ".04em" }}>
                      {m.username} · {m.role}
                    </div>
                  )}
                  <div style={{
                    background: s.bg,
                    border: `1px solid ${s.border}`,
                    borderRadius: isMine ? "10px 10px 2px 10px" : "10px 10px 10px 2px",
                    padding: "6px 10px",
                    fontSize: "0.82rem",
                    color: "#f1f5f9",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                  }}>
                    {m.message}
                  </div>
                  <div style={{ fontSize: "0.6rem", color: "#334155",
                    textAlign: isMine ? "right" : "left", marginTop: 2 }}>
                    {formatTime(m.created_at)}
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>

          {/* Input */}
          <div style={{ display: "flex", gap: 6, padding: "8px 10px",
            borderTop: "1px solid #1e293b", background: "#0d1526" }}>
            <textarea
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={onKey}
              placeholder="Type a message… (Enter to send)"
              rows={1}
              style={{
                flex: 1, background: "#0a1020", border: "1px solid #1e293b",
                borderRadius: 6, color: "#f1f5f9", fontSize: "0.8rem",
                padding: "5px 8px", outline: "none", resize: "none",
                fontFamily: "inherit",
              }}
            />
            <button
              type="button"
              disabled={sending || !draft.trim()}
              onClick={send}
              style={{
                background: "#2563eb", border: "none", borderRadius: 6,
                color: "#fff", padding: "4px 12px", fontSize: "0.78rem",
                fontWeight: 700, cursor: sending || !draft.trim() ? "default" : "pointer",
                opacity: sending || !draft.trim() ? 0.4 : 1,
                flexShrink: 0,
              }}
            >Send</button>
          </div>
        </div>
      )}
    </div>
  );
}
