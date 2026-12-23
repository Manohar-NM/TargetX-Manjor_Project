import { COOKIE_NAME } from "@shared/const";

const AUTH_TOKEN_STORAGE_KEY = "targetx_session_token";
const LEGACY_SESSION_COOKIE_KEY = "manus-cookie";

/**
 * Reads the persisted Bearer session token from localStorage (survives WebView restarts),
 * with fallback to the legacy sessionStorage preview key.
 */
export function getStoredAuthToken(): string | null {
  try {
    const persisted = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)?.trim();
    if (persisted) {
      return persisted;
    }
  } catch {
    // localStorage unavailable
  }

  try {
    const raw = sessionStorage.getItem(LEGACY_SESSION_COOKIE_KEY);
    if (raw) {
      const prefix = `${COOKIE_NAME}=`;
      const pair = raw.split(";").find(entry => entry.trim().startsWith(prefix));
      const token = pair?.trim().slice(prefix.length).trim();
      if (token) {
        return token;
      }
    }
  } catch {
    // sessionStorage unavailable
  }

  return null;
}

export function setStoredAuthToken(token: string | null | undefined): void {
  const normalized = token?.trim();
  try {
    if (normalized) {
      localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // localStorage unavailable
  }
}

export function clearStoredAuthToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // localStorage unavailable
  }
  try {
    sessionStorage.removeItem(LEGACY_SESSION_COOKIE_KEY);
  } catch {
    // sessionStorage unavailable
  }
}

export function getAuthHeaders(): Record<string, string> {
  const token = getStoredAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
