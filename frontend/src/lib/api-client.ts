import axios, { isAxiosError } from "axios";
import { env } from './../../env';

export const api = axios.create({
  baseURL: env.NEXT_PUBLIC_API_URL,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("accessToken");

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

// Refresh queue interceptor
let isRefreshing = false;
const refreshSubscribers: any[] = [];

function subscribeTokenRefresh(cb: any) {
  refreshSubscribers.push(cb);
}

function onRefreshed(token: string) {
  refreshSubscribers.forEach((cb) => cb(token));
  refreshSubscribers.length = 0;
}
// Refresh queue interceptor end

api.interceptors.response.use(
  (response) => response,

  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise((resolve) => {
          subscribeTokenRefresh((token: string) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            resolve(api(originalRequest));
          });
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      const refreshToken = localStorage.getItem("refreshToken");

      try {
        const res = await axios.post(`${env.NEXT_PUBLIC_API_URL}/auth/refresh`, {
          refreshToken,
        });

        const newToken = res.data.accessToken;

        localStorage.setItem("accessToken", newToken);
        // Refresh tokens rotate: the old one no longer works, keep the new one.
        localStorage.setItem("refreshToken", res.data.refreshToken);
        document.cookie = `accessToken=${newToken}; path=/`

        onRefreshed(newToken);

        isRefreshing = false;

        originalRequest.headers.Authorization = `Bearer ${newToken}`;

        return api(originalRequest);
      } catch {
        isRefreshing = false;
        localStorage.clear();
        window.location.href = "/login";
      }
    }

    return Promise.reject(error);
  }
);

/** NestJS / class-validator often return `{ message: string | string[] }` in the body; Axios still sets `error.message` to the generic status text. */
export function getApiErrorMessage(error: unknown, fallback = "Ошибка запроса"): string {
  if (isAxiosError(error)) {
    const data = error.response?.data as { message?: string | string[] } | undefined;
    if (data?.message != null) {
      return Array.isArray(data.message) ? data.message.join(", ") : String(data.message);
    }
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return fallback;
}
