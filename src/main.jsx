import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";

// Bootstrap CSS (npm install bootstrap)
import "bootstrap/dist/css/bootstrap.min.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter basename="/labeling/f0d31354-1674-4915-9f70-5583a95e327b">
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
