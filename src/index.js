import { getApp } from "./bootstrap.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const app = await getApp().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

app.listen(config.port, () => {
  console.log(`Sinai Collaterals backend listening on ${config.port}`);
});
