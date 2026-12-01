import axios from "axios";

export const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1",
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = typeof window !== "undefined" ? localStorage.getItem("access_token") : null;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const orgId = typeof window !== "undefined" ? localStorage.getItem("current_org_id") : null;
  if (orgId) {
    config.headers["x-organization-id"] = orgId;
  }
  return config;
});

/**
 * 公开认证端点：这些接口自身就会以 401/400 表达业务结果（如密码错误、
 * 重置令牌失效），不能触发“会话失效 → 强制跳转登录页”的逻辑，否则会把
 * 页面上刚渲染的错误提示随整页重载销毁（回归：登录失败看不到原因）。
 */
const PUBLIC_AUTH_PATH =
  /\/auth\/(login|register|forgot-password|reset-password|verify-email|resend-verification|oauth)(\/|$)/;

export function isPublicAuthRequest(url?: string): boolean {
  return !!url && PUBLIC_AUTH_PATH.test(url);
}

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !isPublicAuthRequest(err.config?.url)) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("collabspace:logout"));
        void import("./document-provider").then((m) => m.clearDocumentCaches());
        localStorage.removeItem("access_token");
        localStorage.removeItem("current_org_id");
        window.location.href = "/login";
      }
    }
    return Promise.reject(err);
  },
);
