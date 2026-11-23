import type { Config } from "drizzle-kit";

export default {
  schema: "./src/lib/db/schema.ts",
  out: "./supabase/migrations",
  dialect: "postgresql",
  dbCredentials: {
    // DATABASE_URL_UNPOOLED: Supabase direct connection (port 5432).
    // Required for migrations and scripts — the transaction pooler (DATABASE_URL)
    // does not support DDL statements.
    // Set locally in .env.local; do NOT add to Vercel runtime environment variables.
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "",
  },
} satisfies Config;
