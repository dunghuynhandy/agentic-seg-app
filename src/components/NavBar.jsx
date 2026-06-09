import React from "react";
import { Link } from "react-router-dom";

export default function NavBar({ role, username, onLogout }) {
  const isSup = role === "supervisor" || role === "admin" || role === "boss" || role === "reviewer";

  return (
    <nav className="navbar navbar-expand-lg navbar-dark bg-dark">
      <div className="container-fluid">
        <Link className="navbar-brand" to={isSup ? "/sup" : "/"}>
          AGENTIC SEG APP
        </Link>
        <button
          className="navbar-toggler"
          type="button"
          data-bs-toggle="collapse"
          data-bs-target="#navContent"
        >
          <span className="navbar-toggler-icon" />
        </button>

        <div className="collapse navbar-collapse" id="navContent">
          <ul className="navbar-nav me-auto mb-2 mb-lg-0">
            {role === "labeler" && (
              <>
                <li className="nav-item">
                  <Link className="nav-link" to="/batch_labeling">Batches</Link>
                </li>
                <li className="nav-item">
                  <Link className="nav-link" to="/replay">Replay</Link>
                </li>
                <li className="nav-item">
                  <Link className="nav-link" to="/feedback">Feedback</Link>
                </li>
              </>
            )}
            {isSup && (
              <>
                <li className="nav-item">
                  <Link className="nav-link" to="/sup">Batches</Link>
                </li>
                <li className="nav-item">
                  <Link className="nav-link" to="/sup/status">Status</Link>
                </li>
                <li className="nav-item">
                  <Link className="nav-link" to="/sup/management">Management</Link>
                </li>
                <li className="nav-item">
                  <Link className="nav-link" to="/replay">Replay</Link>
                </li>
                {(role === "admin" || role === "boss") && (
                  <>
                    <li className="nav-item">
                      <Link className="nav-link" to="/sup/query_log">Query Log</Link>
                    </li>
                    <li className="nav-item">
                      <Link className="nav-link" to="/sup/credential">Credentials</Link>
                    </li>
                  </>
                )}
              </>
            )}
          </ul>

          <div className="d-flex align-items-center text-white gap-2">
            {username && <span>{username} ({role})</span>}
            <button className="btn btn-outline-light btn-sm" onClick={onLogout}>
              Logout
            </button>
          </div>
        </div>
      </div>
    </nav>
  );
}
