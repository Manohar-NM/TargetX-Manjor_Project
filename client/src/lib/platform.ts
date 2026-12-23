import { Capacitor } from "@capacitor/core";

/**
 * Single runtime guard for Android/iOS Capacitor APK builds.
 * Returns false on all web browsers (Vercel/Render desktop & mobile web).
 */
export function isNativeApk(): boolean {
  return Capacitor.isNativePlatform();
}
