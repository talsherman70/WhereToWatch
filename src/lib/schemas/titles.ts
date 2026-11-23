import { z } from "zod";
import { availabilityObservationSchema } from "./availability";

export const titleTypeSchema = z.enum(["MOVIE", "SERIES"]);

export const titleSchema = z.object({
  id: z.string().uuid(),
  type: titleTypeSchema,
  canonicalTitle: z.string().min(1),
  originalTitle: z.string().nullable(),
  synopsis: z.string().nullable(),
  releaseYear: z.number().int().nullable(),
  firstAirYear: z.number().int().nullable(),
  runtime: z.number().int().positive().nullable(),
  seasonCount: z.number().int().positive().nullable(),
  posterUrl: z.string().url().nullable(),
  backdropUrl: z.string().url().nullable(),
  rating: z.number().min(0).max(10).nullable(),
  genres: z.array(z.string()),
  availability: z.array(availabilityObservationSchema),
});
export type Title = z.infer<typeof titleSchema>;

export const titleListItemSchema = titleSchema.omit({ synopsis: true, backdropUrl: true });
export type TitleListItem = z.infer<typeof titleListItemSchema>;
