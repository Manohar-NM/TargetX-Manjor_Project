import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import type { User } from "../../drizzle/schema";

interface LocalUserRecord {
  id: number;
  openId: string;
  name: string;
  email: string | null;
  passwordHash: string;
  role: "user" | "admin";
  createdAt: string;
  updatedAt: string;
  lastSignedIn: string;
}

const STORE_PATH = path.join(os.tmpdir(), "targetx-local-auth-users.json");

function loadStore(): Map<string, LocalUserRecord> {
  const map = new Map<string, LocalUserRecord>();
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, "utf-8");
      const parsed = JSON.parse(raw) as LocalUserRecord[];
      for (const item of parsed) {
        if (item?.openId) {
          map.set(item.openId, item);
        }
      }
    }
  } catch {
    // Start with empty store if unreadable
  }
  return map;
}

function saveStore(map: Map<string, LocalUserRecord>): void {
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(Array.from(map.values())), "utf-8");
  } catch {
    // Non-fatal in read-only environments
  }
}

const localUsers = loadStore();
let nextLocalId =
  Array.from(localUsers.values()).reduce((max, u) => Math.max(max, u.id), 1000) + 1;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function registerLocalUser(input: {
  username: string;
  email: string;
  password: string;
}): LocalUserRecord {
  const openId = `local:${input.username.toLowerCase()}`;
  if (localUsers.has(openId)) {
    throw new Error("An account with that username already exists");
  }
  const now = new Date().toISOString();
  const record: LocalUserRecord = {
    id: nextLocalId++,
    openId,
    name: input.username,
    email: input.email,
    passwordHash: hashPassword(input.password),
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  };
  localUsers.set(openId, record);
  saveStore(localUsers);
  return record;
}

export function authenticateLocalUser(input: {
  username: string;
  password: string;
}): LocalUserRecord | null {
  const openId = `local:${input.username.toLowerCase()}`;
  const record = localUsers.get(openId);
  if (!record) return null;
  if (!verifyPassword(input.password, record.passwordHash)) return null;

  record.lastSignedIn = new Date().toISOString();
  record.updatedAt = record.lastSignedIn;
  saveStore(localUsers);
  return record;
}

export function getLocalUserByOpenId(openId: string): User | undefined {
  const record = localUsers.get(openId);
  if (!record) return undefined;
  return {
    id: record.id,
    openId: record.openId,
    name: record.name,
    email: record.email,
    loginMethod: "local",
    role: record.role,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
    lastSignedIn: new Date(record.lastSignedIn),
  };
}
