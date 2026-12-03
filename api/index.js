import { getApp } from "../src/bootstrap.js";

// Vercel serverless entry. Every request is routed here (see vercel.json)
// and handed to the same Express app that src/index.js runs locally.
export default async function handler(req, res) {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (error) {
    console.error(error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: { message: "The server is not configured correctly." } }));
  }
}
