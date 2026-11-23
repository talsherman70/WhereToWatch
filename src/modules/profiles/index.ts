/**
 * profiles module
 *
 * Owns the user profile entity: creation on first sign-in, country code management,
 * and account deletion workflow including cascading user data removal.
 *
 * Business rules:
 * - One profile per account; country code defaults to "IL" (SPEC §1)
 * - Profile creation is idempotent; re-sign-in must not duplicate the row (FR-003)
 * - Account deletion must cascade to all user-scoped data (FR-012, NFR-002)
 */
