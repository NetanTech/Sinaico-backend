import { createMemoryStore } from "./memory.js";

export async function createStore(config) {
  if (config.store === "memory") return createMemoryStore();
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required. Use STORE=memory only for local development.");
  }
  const { createSupabaseStore } = await import("./supabase.js");
  return createSupabaseStore(config);
}
