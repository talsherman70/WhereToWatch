import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

function createDb() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  const client = postgres(url, {
    prepare: false, // required for Supabase pgBouncer transaction pooling
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
  });
  return drizzle(client, { schema });
}

// Singleton — reuse connection across Next.js hot reloads in dev
declare global {
  var __db: ReturnType<typeof createDb> | undefined;
}

export const db = globalThis.__db ?? (globalThis.__db = createDb());

/** Lazily initialises the DB singleton. Alias for the `db` export. */
export function getDb() {
  return db;
}

export type Db = typeof db;
export * from "./schema";
