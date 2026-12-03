import "dotenv/config";

export function loadConfig(env = process.env) {
  const corsOrigin = (env.CORS_ORIGIN || "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  return {
    port: Number(env.PORT || 4000),
    corsOrigin,
    store: env.STORE || "supabase",
    supabaseUrl: env.SUPABASE_URL || "",
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || "",
    jwtSecret: env.JWT_SECRET || "",
    jwtExpiresIn: env.JWT_EXPIRES_IN || "12h",
    adminName: env.ADMIN_NAME || "Administrator",
    adminEmail: env.ADMIN_EMAIL || "",
    adminPassword: env.ADMIN_PASSWORD || "",
    exposeResetToken: env.EXPOSE_RESET_TOKEN === "true",
    appBaseUrl: (env.APP_BASE_URL || "http://localhost:3000").replace(/\/$/, ""),
    zeptomailToken: env.ZEPTOMAIL_TOKEN || "",
    zeptomailEndpoint: env.ZEPTOMAIL_ENDPOINT || "https://api.zeptomail.com/v1.1/email",
    zeptomailBounce: env.ZEPTOMAIL_BOUNCE || "",
    mailFrom: env.MAIL_FROM || "",
    mailFromName: env.MAIL_FROM_NAME || "Sinai Collaterals",
  };
}
