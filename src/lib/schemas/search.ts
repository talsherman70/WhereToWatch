import { z } from "zod";
import { v1ProviderSlugSchema } from "./providers";
import { titleListItemSchema } from "./titles";

export const searchRequestSchema = z.object({
  q: z.string().min(1).max(500),
  type: z.enum(["MOVIE", "SERIES"]).optional(),
  genres: z.array(z.string()).optional(),
  providers: z.array(v1ProviderSlugSchema).min(1),
  country: z.string().length(2).default("IL"),
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(50).default(20),
});
export type SearchRequest = z.infer<typeof searchRequestSchema>;

export const searchModeSchema = z.enum(["LEXICAL", "SEMANTIC", "HYBRID"]);

export const searchResponseSchema = z.object({
  items: z.array(titleListItemSchema),
  nextCursor: z.string().nullable(),
  searchMode: searchModeSchema,
  degraded: z.boolean(),
  totalHint: z.number().int().optional(),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;
