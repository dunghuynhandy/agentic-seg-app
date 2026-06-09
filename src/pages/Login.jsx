import React, { useState, useEffect } from "react";
import api from "../api";
import { auth } from "../auth";
import { useNavigate } from "react-router-dom";
import "./Login.css";

export default function Login({ onAuthed }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [error, setError]       = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [role, setRole]         = useState("labeler");
  const navigate = useNavigate();

  useEffect(() => {
    const saved = auth.getRememberedUsername();
    if (saved) setUsername(saved);
    const token = auth.getToken();
    if (token) {
      api.get("/auth/me")
        .then((res) => {
          onAuthed?.(res.data);
          const r = res.data.role;
          navigate(r === "labeler" ? "/" : "/sup", { replace: true });
        })
        .catch(() => {});
    }
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError("");
    try {
      const res = await api.post("/auth/login", { username, password });
      auth.saveSession(res.data, remember);
      onAuthed?.(res.data);
      navigate(res.data.role === "labeler" ? "/" : "/sup", { replace: true });
    } catch (err) {
      setError(err?.response?.data?.detail || "Login failed");
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await api.post("/auth/create_user", { username, password, role });
      alert(`User "${username}" created as ${role}.`);
      setIsCreating(false);
      setUsername(""); setPassword("");
    } catch (err) {
      setError(err?.response?.data?.detail || "Account creation failed");
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        {/* Brand */}
        <div className="login-brand">
          <span className="login-brand-icon">◈</span>
          <span className="login-brand-name">AGENTIC SEG APP</span>
        </div>

        <h2 className="login-title">
          {isCreating ? "Create account" : "Sign in"}
        </h2>
        <p className="login-sub">Segmentation labeling platform</p>

        <form onSubmit={isCreating ? handleCreate : handleLogin} className="login-form">
          <div className="login-field">
            <label className="login-label">Username</label>
            <input
              className="login-input"
              autoComplete="username"
              value={username}
              onChange={e => setUsername(e.target.value)}
              required
            />
          </div>

          <div className="login-field">
            <label className="login-label">Password</label>
            <input
              className="login-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
            />
          </div>

          {isCreating && (
            <div className="login-field">
              <label className="login-label">Role</label>
              <select
                className="login-input"
                value={role}
                onChange={e => setRole(e.target.value)}
              >
                <option value="labeler">Labeler</option>
                <option value="reviewer">Reviewer</option>
              </select>
            </div>
          )}

          {!isCreating && (
            <label className="login-check">
              <input
                type="checkbox"
                checked={remember}
                onChange={e => setRemember(e.target.checked)}
              />
              <span>Remember me</span>
            </label>
          )}

          {error && <div className="login-error">{error}</div>}

          <button className="login-btn" type="submit">
            {isCreating ? "Create account" : "Sign in"}
          </button>

          <button
            type="button"
            className="login-toggle"
            onClick={() => { setIsCreating(!isCreating); setError(""); }}
          >
            {isCreating ? "← Back to sign in" : "Create a new account"}
          </button>
        </form>
      </div>
    </div>
  );
}
