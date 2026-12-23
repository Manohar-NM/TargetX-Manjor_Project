import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import os from "os";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { registerPipelineEventRoutes } from "../pipeline/pipelineEvents";
import { shutdownMlWorker } from "../pipeline/mlPredictor";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

function getLocalNetworkIPv4(): string | null {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal && entry.address) {
        return entry.address;
      }
    }
  }
  return null;
}

function isPortAvailable(port: number, host: string = "0.0.0.0"): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, host, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000, host: string = "0.0.0.0"): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port, host)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort} on host ${host}`);
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  const server = createServer(app);

  // CORS for Capacitor Android WebView and standalone Vercel web deployments
  const allowedOrigins = new Set<string>([
    "https://localhost",
    "http://localhost",
    "capacitor://localhost",
    ...(process.env.CORS_ORIGIN ?? "")
      .split(",")
      .map(origin => origin.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  ]);

  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin;
    const normalizedOrigin = requestOrigin?.replace(/\/+$/, "");

    if (normalizedOrigin && allowedOrigins.has(normalizedOrigin)) {
      res.setHeader("Access-Control-Allow-Origin", requestOrigin!);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    }

    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }

    next();
  });

  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  registerPipelineEventRoutes(app);

  // Direct health check endpoints for cloud load balancers and container orchestrators
  app.get(["/health", "/api/health"], (_req, res) => {
    res.status(200).json({
      status: "ok",
      uptime: process.uptime(),
      timestamp: Date.now(),
    });
  });

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Public HTTP server binding:
  // Render and cloud container platforms require binding to host 0.0.0.0 and process.env.PORT.
  const host = process.env.HOST || "0.0.0.0";
  let port: number;

  if (process.env.PORT) {
    port = parseInt(process.env.PORT, 10);
    if (isNaN(port) || port <= 0) {
      throw new Error(`Invalid PORT environment variable: "${process.env.PORT}"`);
    }
  } else {
    port = await findAvailablePort(3000, host);
  }

  server.on("error", (err: NodeJS.ErrnoException) => {
    console.error(`[Server Error] Failed to bind to ${host}:${port}:`, err.message);
    process.exit(1);
  });

  server.listen(port, host, () => {
    const env = process.env.NODE_ENV || "development";
    if (env === "production") {
      console.log(`Server listening on http://${host}:${port}/ (environment: production)`);
    } else {
      console.log(`TargetX development server running (bound to ${host}:${port}, environment: ${env}):`);
      console.log(`  Local: http://localhost:${port}/`);
      const networkIp = getLocalNetworkIPv4();
      if (networkIp) {
        console.log(`  Network: http://${networkIp}:${port}/`);
      }
    }
  });

  const handleShutdown = () => {
    shutdownMlWorker();
  };
  process.once("SIGTERM", handleShutdown);
  process.once("SIGINT", handleShutdown);
}

startServer().catch(console.error);
