import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.BASE_URL + "api",
  timeout: 300000, // 1 minute (in milliseconds)
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/** Fetch boxes for a query (labeling flow only; uses /labeling/get_boxes). */
export function getBoxesForQuery(queryId) {
  return api.get("/labeling/get_boxes", { params: { query_id: queryId } }).then((res) => res.data?.boxes ?? []);
}

export default api;
