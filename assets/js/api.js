// Thin client for the Cloudflare Worker. The user id always comes from the verified JWT on the server.
import { API_BASE } from "./config.js";
import { getToken } from "./auth.js";
export class ApiError extends Error { constructor(m, code, status) { super(m); this.code = code; this.status = status; } }
export async function api(path, { method = "GET", body } = {}) {
  if (!API_BASE) throw new ApiError("The store backend is not live yet.", "no_backend", 0);
  const token = await getToken();
  if (!token) throw new ApiError("Please sign in first.", "auth", 401);
  const res = await fetch(API_BASE + path, { method, headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.message || "Request failed.", data.error || "error", res.status);
  return data;
}
