import bcrypt from "bcryptjs";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createServices } from "./services.js";
import { createStore } from "./store/index.js";

let appPromise;

// Builds the Express app once per process. Shared by the local server
// (src/index.js) and the Vercel serverless entry (api/index.js).
export function getApp(env = process.env) {
  if (!appPromise) {
    appPromise = buildApp(env).catch((error) => {
      appPromise = undefined;
      throw error;
    });
  }
  return appPromise;
}

async function buildApp(env) {
  const config = loadConfig(env);
  if (!config.jwtSecret) {
    throw new Error("Set JWT_SECRET before starting the backend.");
  }

  const store = await createStore(config);
  if (config.adminEmail && config.adminPassword) {
    const existing = await store.findUserByEmail(config.adminEmail);
    if (!existing) {
      await store.insertUser({
        name: config.adminName,
        email: config.adminEmail,
        role: "Administrator",
        status: "active",
        passwordHash: await bcrypt.hash(config.adminPassword, 10),
      });
      console.log(`Created administrator ${config.adminEmail}`);
    }
  }

  return createApp(createServices(store, config), config);
}
