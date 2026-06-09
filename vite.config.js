import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const BACKEND_URL = "http://127.0.0.1:8000";
const APP_BASE = "/labeling/f0d31354-1674-4915-9f70-5583a95e327b/";

export default defineConfig({
  plugins: [
    react(),
      {
      name: "rewrite-base",
      configureServer(server) {
        const proxyKeys = Object.keys(server.config.server?.proxy || {});
        server.middlewares.use((req, _res, next) => {
          const isProxyPath = proxyKeys.some((k) => req.url?.startsWith(k));
          if (!isProxyPath && !req.url?.startsWith(APP_BASE)) {
            req.url = APP_BASE.slice(0, -1) + req.url;
          }
          next();
        });
      },
    },
  ],
  base: APP_BASE,

  server: {
    host: true,
    port: 8080,
    open: true,
    watch: {
      ignored: ["**/node_modules/**", "**/public/images/**", "**/backend/**"],
    },
    fs: {
      // Ignore .gstmp files
      ignore: ["**/*.gstmp"],
    },
    allowedHosts: true,

    proxy: {
      // 🧩 Core API
      "/api": {
        target: BACKEND_URL,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""), // remove /api prefix
      },

      // 🔐 Authentication
      "/auth/create_user": { target: BACKEND_URL, changeOrigin: true },
      "/auth/me": { target: BACKEND_URL, changeOrigin: true },
      "/auth/login": { target: BACKEND_URL, changeOrigin: true },

      // 🏷️ Labeling & Metadata
      "/labeling/get_metadata": { target: BACKEND_URL, changeOrigin: true },
      "/get_metadata": { target: BACKEND_URL, changeOrigin: true },

      // 🔍 Query-related
      "/click": { target: BACKEND_URL, changeOrigin: true },
      "/query_log": { target: BACKEND_URL, changeOrigin: true },
      "/edit_query": { target: BACKEND_URL, changeOrigin: true },
      "/get_one_query": { target: BACKEND_URL, changeOrigin: true },
      "/get_latest_example": { target: BACKEND_URL, changeOrigin: true },

      // 🧠 Box / mask management (labeling uses /clear_box; proxy forwards to backend /clear_mask)
      "/get_masks": { target: BACKEND_URL, changeOrigin: true },
      "/save_mask": { target: BACKEND_URL, changeOrigin: true },
      "/api/clear_box": {
        target: BACKEND_URL,
        changeOrigin: true,
        rewrite: () => "/clear_mask",
      },
      "/clear_mask": { target: BACKEND_URL, changeOrigin: true },
      "/save_box": { target: BACKEND_URL, changeOrigin: true },
      "/submit_batch": { target: BACKEND_URL, changeOrigin: true },
      "/withdraw_batch": { target: BACKEND_URL, changeOrigin: true },
      // 📜 Logs & Previews
      "/logs": { target: BACKEND_URL, changeOrigin: true },
      "/preview": { target: BACKEND_URL, changeOrigin: true },

      // 👀 Reviewer Tools
      "/reviewer/get_labeler_overview": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/supervisor/get_labeler_overview": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/save_password": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/supervisor/get_metadata": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/supervisor/get_overall_metadata": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/supervisor/get_worker_metadata": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/add_tag": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/delete_tag": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/review/get_metadata": { target: BACKEND_URL, changeOrigin: true }, // added path
      "/supervisor/credential": { target: BACKEND_URL, changeOrigin: true }, // added path
      "/review/edit_status": { target: BACKEND_URL, changeOrigin: true }, // added path
      "/supervisor/edit_status": { target: BACKEND_URL, changeOrigin: true }, // added path
      "/get_feedback": { target: BACKEND_URL, changeOrigin: true }, // added path
      "/get_all_feedback": { target: BACKEND_URL, changeOrigin: true }, // added path
      "/labeling/get_query": { target: BACKEND_URL, changeOrigin: true }, // added path
      "/supervisor/get_batch_management": {
        target: BACKEND_URL,
        changeOrigin: true,
      }, // added path
      "/labeling/get_metadata_batch_status": {
        target: BACKEND_URL,
        changeOrigin: true,
      }, // added path
      "/supervisor/batch/move": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
      "/lock_batch": { target: BACKEND_URL, changeOrigin: true },
    },
  },
});
