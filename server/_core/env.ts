const isProduction = process.env.NODE_ENV === "production";

// Enforce non-empty JWT_SECRET in production.
// Missing production secrets cause safe startup failure to prevent insecure token signing.
if (isProduction) {
  const secret = process.env.JWT_SECRET;
  if (!secret || typeof secret !== "string" || secret.trim().length === 0) {
    throw new Error(
      "[Security] FATAL: Production environment requires a non-empty JWT_SECRET. Server startup aborted."
    );
  }
}

export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET || (isProduction ? "" : "targetx_development_jwt_secret_insecure_local_only"),
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction,
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
};
