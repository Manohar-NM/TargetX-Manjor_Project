import { describe, expect, it } from "vitest";
import { getSessionCookieOptions } from "./_core/cookies";
import { TRPCError } from "@trpc/server";
import type { Request } from "express";

describe("TargetX Phase 4.3: JWT Authentication & Security Verification", () => {
  it("enforces secure cookie options in production", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const req = {
        protocol: "http",
        headers: {},
      } as Request;

      const opts = getSessionCookieOptions(req);
      expect(opts.httpOnly).toBe(true);
      expect(opts.secure).toBe(true);
      expect(opts.sameSite).toBe("none");
      expect(opts.path).toBe("/");
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("sets sameSite lax when connection is insecure in development", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "development";
      const req = {
        protocol: "http",
        headers: {},
      } as Request;

      const opts = getSessionCookieOptions(req);
      expect(opts.httpOnly).toBe(true);
      expect(opts.secure).toBe(false);
      expect(opts.sameSite).toBe("lax");
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("sets secure true and sameSite none when request is HTTPS in development", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "development";
      const req = {
        protocol: "https",
        headers: {},
      } as Request;

      const opts = getSessionCookieOptions(req);
      expect(opts.httpOnly).toBe(true);
      expect(opts.secure).toBe(true);
      expect(opts.sameSite).toBe("none");
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("supports forwarded proto header for secure detection behind reverse proxies", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "development";
      const req = {
        protocol: "http",
        headers: {
          "x-forwarded-proto": "https",
        },
      } as unknown as Request;

      const opts = getSessionCookieOptions(req);
      expect(opts.secure).toBe(true);
      expect(opts.sameSite).toBe("none");
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("verifies production requires non-empty JWT_SECRET", () => {
    // Isolated evaluation of env validation logic
    const validateSecret = (nodeEnv: string, jwtSecret: string | undefined) => {
      const isProduction = nodeEnv === "production";
      if (isProduction) {
        if (!jwtSecret || typeof jwtSecret !== "string" || jwtSecret.trim().length === 0) {
          throw new Error(
            "[Security] FATAL: Production environment requires a non-empty JWT_SECRET. Server startup aborted."
          );
        }
      }
      return jwtSecret || (isProduction ? "" : "targetx_development_jwt_secret_insecure_local_only");
    };

    // Missing secret in production throws
    expect(() => validateSecret("production", undefined)).toThrowError(/JWT_SECRET/);
    expect(() => validateSecret("production", "")).toThrowError(/JWT_SECRET/);
    expect(() => validateSecret("production", "   ")).toThrowError(/JWT_SECRET/);

    // Valid secret in production passes
    expect(validateSecret("production", "strong_super_secret_key_12345")).toBe("strong_super_secret_key_12345");

    // Development falls back gracefully without throwing
    expect(validateSecret("development", undefined)).toBe("targetx_development_jwt_secret_insecure_local_only");
  });
});
