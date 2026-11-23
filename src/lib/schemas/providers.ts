import { z } from "zod";

export const providerSlugSchema = z.enum(["netflix", "prime", "apple", "hbo", "disney"]);
export type ProviderSlug = z.infer<typeof providerSlugSchema>;

export const v1ProviderSlugSchema = z.enum(["netflix", "prime", "apple", "hbo"]);
export type V1ProviderSlug = z.infer<typeof v1ProviderSlugSchema>;

export const providerSchema = z.object({
  id: z.string().uuid(),
  slug: providerSlugSchema,
  displayName: z.string(),
  active: z.boolean(),
});
export type Provider = z.infer<typeof providerSchema>;
