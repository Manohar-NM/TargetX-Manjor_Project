import { defineConfig } from "drizzle-kit";
import fs from "fs";
import path from "path";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required to run drizzle commands");
}

const cleanUrl = connectionString
  .trim()
  .replace(/\?ssl-mode=[^&]+(&|$)/i, "?")
  .replace(/\?ssl=[^&]+(&|$)/i, "?")
  .replace(/\?$/, "");
const u = new URL(cleanUrl.replace(/^mysql:/, "http:"));

const caPath = path.resolve(process.cwd(), "certs", "aiven-ca.pem");
const ssl =
  u.hostname.endsWith(".aivencloud.com") && fs.existsSync(caPath)
    ? {
        ca: fs.readFileSync(caPath, "utf-8"),
        rejectUnauthorized: true,
      }
    : u.hostname.includes("tidbcloud.com") || /ssl-mode=REQUIRED/i.test(connectionString)
      ? {
          minVersion: "TLSv1.2" as const,
          rejectUnauthorized: true,
        }
      : undefined;

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle",
  dialect: "mysql",
  dbCredentials: {
    host: u.hostname,
    port: parseInt(u.port || "3306", 10),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.slice(1),
    ...(ssl ? { ssl } : {}),
  },
});
