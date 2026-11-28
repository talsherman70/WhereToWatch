/**
 * Onboarding page — mandatory provider selection before browsing.
 *
 * Server component: fetches available providers from DB, renders the
 * client ProviderSelector with any existing selection pre-filled.
 *
 * FR-001: guests must select >=1 provider.
 * FR-002: selection stored locally; no account required.
 */

import { cookies } from "next/headers";
import { Sparkles } from "lucide-react";
import { getDb } from "../../src/lib/db";
import { getActiveProviders } from "../../src/modules/profiles/service";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../src/lib/guest-context";
import { ProviderSelector } from "../../src/components/providers/ProviderSelector";

const COVERAGE_NOTES: Record<string, string | null> = {
  apple:
    "Series coverage is comprehensive. Movie coverage is limited — only Apple TV+ originals and select titles are included.",
};

export default async function OnboardingPage() {
  const cookieStore = await cookies();
  const rawProviders = cookieStore.get(GUEST_PROVIDERS_COOKIE)?.value;
  const existingSlugs = parseGuestProviderCookie(rawProviders);

  const db = getDb();
  const dbProviders = await getActiveProviders(db);

  const providers = dbProviders.map((p) => ({
    ...p,
    coverageNote: COVERAGE_NOTES[p.slug] ?? null,
  }));

  const isEditing = existingSlugs.length > 0;

  return (
    <div className="mx-auto max-w-2xl px-4 py-16 text-center md:px-8">
      <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-secondary px-3 py-1 text-xs font-semibold text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5 text-ai" aria-hidden="true" />
        Streaming discovery for Israel
      </p>
      <h1 className="font-display text-5xl tracking-tight md:text-6xl">
        {isEditing ? "Edit services" : "Pick your services"}
      </h1>
      <p className="mt-3 text-muted-foreground">
        {isEditing
          ? "Update the services you want to browse."
          : "Select the streaming services you subscribe to in Israel. We&apos;ll show only titles available on your plan."}
      </p>

      <div className="mt-12">
        <ProviderSelector
          providers={providers}
          preSelectedSlugs={existingSlugs}
          redirectTo="/"
        />
      </div>

      <p className="mt-6 text-xs text-muted-foreground">
        Note: Apple TV+ movie coverage is limited — only series and select originals are
        indexed. Rent/buy titles from the iTunes Store are excluded.
      </p>
    </div>
  );
}
