import { z } from "zod";

export const offerTypeSchema = z.enum(["SUBSCRIPTION", "RENT", "BUY", "FREE", "UNKNOWN"]);
export const availabilityStatusSchema = z.enum([
  "VERIFIED",
  "STALE",
  "UNVERIFIED",
  "UNAVAILABLE",
]);
export const availabilityScopeSchema = z.enum(["TITLE", "SEASON"]);
export const availabilitySourceSchema = z.enum([
  "movie_of_the_night",
  "tmdb_watch_providers",
]);

export const availabilityObservationSchema = z.object({
  providerId: z.string().uuid(),
  providerSlug: z.string(),
  offerType: offerTypeSchema,
  scope: availabilityScopeSchema,
  status: availabilityStatusSchema,
  source: availabilitySourceSchema,
  checkedAt: z.string().datetime(),
  validUntil: z.string().datetime().nullable(),
  deepLink: z.string().url().nullable(),
  fallbackLink: z.string().url().nullable(),
  tierNote: z.string().nullable(),
  seasonNumber: z.number().int().positive().nullable(),
});
export type AvailabilityObservation = z.infer<typeof availabilityObservationSchema>;
