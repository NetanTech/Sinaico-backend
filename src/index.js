import bcrypt from "bcryptjs";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createServices } from "./services.js";
import { createStore } from "./store/index.js";

const config = loadConfig();
if (!config.jwtSecret) {
  console.error("Set JWT_SECRET before starting the backend.");
  process.exit(1);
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

const app = createApp(createServices(store, config), config);
app.listen(config.port, () => {
  console.log(`Sinai Collaterals backend listening on ${config.port}`);
});
