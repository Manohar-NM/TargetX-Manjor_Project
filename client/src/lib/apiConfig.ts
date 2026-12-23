/**
 * Base API origin for TargetX clients.
 * - Render single-service web deploy: VITE_API_BASE_URL is unset -> uses current window origin.
 * - Vercel Web / Capacitor Android APK: VITE_API_BASE_URL="https://target-x.onrender.com".
 */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (API_BASE_URL) {
    return `${API_BASE_URL}${normalizedPath}`;
  }
  if (typeof window !== "undefined") {
    return `${window.location.origin}${normalizedPath}`;
  }
  return `http://localhost:3000${normalizedPath}`;
}
