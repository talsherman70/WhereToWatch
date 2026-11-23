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
import { getDb } from "../../src/lib/db";
import { getActiveProviders } from "../../src/modules/profiles/service";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../../src/lib/guest-context";
import { ProviderSelector } from "../../src/components/providers/ProviderSelector";

// Static coverage notes per provider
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
    <div className="mx-auto max-w-2xl py-12 text-center">
      <h1 className="text-3xl font-bold tracking-tight text-gray-100">
        {isEditing ? "Edit your streaming services" : "Welcome to WhereToWatch"}
      </h1>
      <p className="mt-3 text-gray-400">
        {isEditing
          ? "Select the services you want to browse."
          : "Select the streaming services you subscribe to in Israel."}
      </p>
      <p className="mt-1 text-sm text-gray-500">
        Your selection is saved locally. No account required.
      </p>

      <div className="mt-10">
        <ProviderSelector
          providers={providers}
          preSelectedSlugs={existingSlugs}
          redirectTo="/"
        />
      </div>

      {/* Apple coverage disclaimer */}
      <p className="mt-8 text-xs text-gray-500">
        Note: Apple TV+ movie coverage is limited — only series and select originals are
        indexed. Rent/buy titles from the iTunes Store are excluded.
      </p>
    </div>
  );
}
