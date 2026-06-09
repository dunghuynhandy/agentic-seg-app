import React, { useEffect, useState } from "react";
import { Routes, Route, Navigate, useNavigate } from "react-router-dom";
import api from "./api";
import { auth } from "./auth";
import NavBar from "./components/NavBar.jsx";
import Login from "./pages/Login.jsx";
import Feedback from "./pages/Feedback.jsx";
import SegBatchLabelingPage from "./pages/SegBatchLabeling.jsx";
import SegLabelingPage from "./pages/SegLabelingPage.jsx";
import SegCredential      from "./pages/SegCredential.jsx";
import SegStatusPage      from "./pages/SegStatusPage.jsx";
import SegBatchManagement from "./pages/SegBatchManagement.jsx";
import SegQueryLogPage    from "./pages/SegQueryLogPage.jsx";
import SegSupBatchList  from "./pages/SegSupBatchList.jsx";
import SegReviewPage    from "./pages/SegReviewPage.jsx";
import SegActionReplay  from "./pages/SegActionReplay.jsx";

function PrivateRoute({ children }) {
  return auth.getToken() ? children : <Navigate to="/login" replace />;
}

function LabelerOnly({ role, children }) {
  if (role !== "labeler") return <Navigate to="/sup" replace />;
  return children;
}

function NonLabelerOnly({ role, children }) {
  if (role === "labeler") return <Navigate to="/" replace />;
  return children;
}

/** Admin + Boss only — silently redirects everyone else to /sup */
function AdminOnly({ role, children }) {
  if (role !== "admin" && role !== "boss") return <Navigate to="/sup" replace />;
  return children;
}

/** Blocks direct URL access to /labeling/:batch_id for non-labelers */
function LabelingRoute({ role, children }) {
  // Supervisors who click Review go to /sup/reviewing — redirect them if they land here
  if (role && role !== "labeler") return <Navigate to="/sup/batches" replace />;
  if (!auth.getToken()) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  const [me, setMe] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    const token = auth.getToken();
    if (!token) return;
    api.get("/auth/me")
      .then(res => setMe(res.data))
      .catch(() => { auth.clear(); navigate("/login"); });
  }, []);

  const logout = () => { auth.clear(); setMe(null); navigate("/login"); };
  const role = me?.role || auth.getRole();

  const defaultRedirect = role === "labeler" ? "/" :
    (role === "reviewer" || role === "supervisor" || role === "admin" || role === "boss")
      ? "/sup" : "/login";

  return (
    <div className="min-vh-100 d-flex flex-column">
      {role && <NavBar role={role} username={me?.username} onLogout={logout} />}

      <main className="flex-grow-1">
        <Routes>
          <Route path="/login" element={<Login onAuthed={setMe} />} />

          {/* ── Labeler routes ─────────────────────────────────────── */}
          <Route path="/" element={
            <PrivateRoute>
              <LabelerOnly role={role}>
                <SegBatchLabelingPage />
              </LabelerOnly>
            </PrivateRoute>
          } />
          <Route path="/batch_labeling" element={
            <PrivateRoute>
              <LabelerOnly role={role}>
                <SegBatchLabelingPage />
              </LabelerOnly>
            </PrivateRoute>
          } />
          <Route path="/labeling/:batch_id" element={
            <LabelingRoute role={role}>
              <SegLabelingPage />
            </LabelingRoute>
          } />
          <Route path="/feedback" element={
            <PrivateRoute>
              <LabelerOnly role={role}>
                <Feedback />
              </LabelerOnly>
            </PrivateRoute>
          } />

          {/* ── Supervisor / admin / reviewer / boss routes ─────────── */}
          <Route path="/sup" element={
            <PrivateRoute><NonLabelerOnly role={role}><SegSupBatchList /></NonLabelerOnly></PrivateRoute>
          } />
          <Route path="/sup/batches" element={
            <PrivateRoute><NonLabelerOnly role={role}><SegSupBatchList /></NonLabelerOnly></PrivateRoute>
          } />
          <Route path="/sup/reviewing/:batch_id" element={
            <PrivateRoute><NonLabelerOnly role={role}><SegReviewPage /></NonLabelerOnly></PrivateRoute>
          } />
          <Route path="/sup/status" element={
            <PrivateRoute><NonLabelerOnly role={role}><SegStatusPage /></NonLabelerOnly></PrivateRoute>
          } />
          <Route path="/sup/management" element={
            <PrivateRoute><NonLabelerOnly role={role}><SegBatchManagement /></NonLabelerOnly></PrivateRoute>
          } />
          <Route path="/sup/query_log" element={
            <PrivateRoute><AdminOnly role={role}><SegQueryLogPage /></AdminOnly></PrivateRoute>
          } />
          <Route path="/sup/credential" element={
            <PrivateRoute><AdminOnly role={role}><SegCredential /></AdminOnly></PrivateRoute>
          } />
          <Route path="/replay" element={
            <PrivateRoute><SegActionReplay /></PrivateRoute>
          } />

          {/* Catch-all */}
          <Route path="*" element={<Navigate to={defaultRedirect} replace />} />
        </Routes>
      </main>
    </div>
  );
}
