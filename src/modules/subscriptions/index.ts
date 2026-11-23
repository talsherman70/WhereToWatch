/**
 * subscriptions module
 *
 * Owns provider selection for both guests (local storage) and registered users
 * (server-side via user_subscriptions table). Enforces the invariant that at
 * least one provider must be selected before browsing (FR-001).
 *
 * Business rules:
 * - Guest subscriptions stored in browser local storage only; no PII collected (FR-002)
 * - Registered subscriptions stored server-side and enforced with RLS (FR-003, NFR-001)
 * - Removing all providers returns user to subscription selection (FR-004)
 * - Provider replacement via PUT /me/subscriptions is atomic (API-007)
 */
