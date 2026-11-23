/**
 * interactions module
 *
 * Owns interaction_events recording: searches, result clicks, title views,
 * watchlist changes, ratings, watched/hidden changes.
 *
 * Business rules:
 * - Provider link click is NOT proof of watching; must not trigger watched state (FR-033)
 * - Guest events permitted; only authenticated users have durable server-side histories (FR-037)
 * - Minimal PII collection; define retention policy before production use (NFR-002)
 * - Interaction events inform personalization as weak signals only (FR-031)
 */
