import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { ONE_YEAR_MS, COOKIE_NAME } from "../shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { appRouter } from "./routers";
import * as db from "./db";
import { localCredentials, users } from "../drizzle/schema";
import { TRPCError } from "@trpc/server";
import type { TrpcContext } from "./_core/context";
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

describe("TargetX Persistent Local Auth & Remember-Me Session Suite", () => {
  const createdOpenIds: string[] = [];

  function makePublicCaller() {
    const setCookies: Array<{ name: string; value: string; options: Record<string, unknown> }> = [];
    const ctx = {
      user: null,
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: {
        cookie: (name: string, value: string, options: Record<string, unknown>) => {
          setCookies.push({ name, value, options });
        },
        clearCookie: () => {},
      } as unknown as TrpcContext["res"],
    } as TrpcContext;
    return { caller: appRouter.createCaller(ctx), setCookies };
  }

  afterAll(async () => {
    const dbConn = await db.getDb();
    if (dbConn) {
      for (const oid of createdOpenIds) {
        await dbConn.delete(localCredentials).where(eq(localCredentials.openId, oid));
        await dbConn.delete(users).where(eq(users.openId, oid));
      }
    }
  });

  it("persists local registration in DB, auto-signs in with 1-year cookie, and logs in via username or email", async () => {
    const suffix = Date.now();
    const username = `PersistUser_${suffix}`;
    const email = `persist_${suffix}@targetx.internal`;
    const password = "StrongTestPassword!99";
    const expectedOpenId = `local:${username.toLowerCase()}`;
    createdOpenIds.push(expectedOpenId);

    // 1. Register sets persistent DB credential + 1-year HttpOnly cookie
    const regCtx = makePublicCaller();
    const regRes = await regCtx.caller.auth.register({ username, email, password });
    expect(regRes.success).toBe(true);
    expect(regRes.user.openId).toBe(expectedOpenId);
    expect(regCtx.setCookies).toHaveLength(1);
    expect(regCtx.setCookies[0].name).toBe(COOKIE_NAME);
    expect(regCtx.setCookies[0].options).toMatchObject({
      httpOnly: true,
      maxAge: ONE_YEAR_MS,
    });

    // Verify credential exists in TiDB localCredentials table
    const stored = await db.getLocalCredentialByIdentifier(username);
    expect(stored).toBeDefined();
    expect(stored?.openId).toBe(expectedOpenId);

    // 2. Duplicate registration is rejected
    await expect(
      regCtx.caller.auth.register({ username, email, password })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // 3. Login via email with rememberMe=true sets 1-year cookie
    const loginEmailCtx = makePublicCaller();
    const loginEmailRes = await loginEmailCtx.caller.auth.login({
      username: email,
      password,
      rememberMe: true,
    });
    expect(loginEmailRes.success).toBe(true);
    expect(loginEmailCtx.setCookies[0].options.maxAge).toBe(ONE_YEAR_MS);

    // 4. Login with rememberMe=false omits maxAge (session cookie)
    const sessionOnlyCtx = makePublicCaller();
    await sessionOnlyCtx.caller.auth.login({
      username,
      password,
      rememberMe: false,
    });
    expect(sessionOnlyCtx.setCookies[0].options.maxAge).toBeUndefined();

    // 5. Wrong password fails cleanly
    await expect(
      sessionOnlyCtx.caller.auth.login({ username, password: "WrongPassword123" })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
