/**
 * auth module
 *
 * Owns Supabase Auth integration: session management, sign-in/sign-up/sign-out,
 * server-side session validation, and middleware for protected routes.
 *
 * Business rules:
 * - One profile per authenticated user account (FR-003)
 * - Guest settings stored in browser storage; server never trusts client claims (FR-002)
 * - All user-scoped reads/writes are authorized server-side (NFR-001)
 */
