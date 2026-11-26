"use client";

/**
 * ProviderSelector — onboarding card grid for selecting streaming providers.
 *
 * Renders a card per provider. Cards toggle on click/tap.
 * Requires at least one selection before the CTA button is enabled (FR-001).
 */

import { useState } from "react";
import { useProviders } from "../../context/providers-context";
import { createSupabaseBrowserClient } from "../../lib/supabase/client";

export interface ProviderOption {
  id: string;
  slug: string;
  displayName: string;
  coverageNote: string | null;
}

// Provider brand colors for visual distinction
const PROVIDER_STYLES: Record<string, { bg: string; border: string; text: string }> = {
  netflix: {
    bg: "bg-red-900/30",
    border: "border-red-600",
    text: "text-red-400",
  },
  prime: {
    bg: "bg-cyan-900/30",
    border: "border-cyan-600",
    text: "text-cyan-400",
  },
  apple: {
    bg: "bg-blue-900/30",
    border: "border-blue-600",
    text: "text-blue-400",
  },
  hbo: {
    bg: "bg-purple-900/30",
    border: "border-purple-600",
    text: "text-purple-400",
  },
};

const DEFAULT_STYLE = {
  bg: "bg-gray-800",
  border: "border-gray-600",
  text: "text-gray-400",
};

interface Props {
  providers: ProviderOption[];
  /** Pre-selected slugs (for editing existing selection) */
  preSelectedSlugs?: string[];
  /** After saving, redirect here (default "/") */
  redirectTo?: string;
}

export function ProviderSelector({
  providers,
  preSelectedSlugs = [],
  redirectTo = "/",
}: Props) {
  const { setSelectedSlugs } = useProviders();
  const [selected, setSelected] = useState<Set<string>>(new Set(preSelectedSlugs));
  const [saving, setSaving] = useState(false);

  function toggle(slug: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  async function handleConfirm() {
    if (selected.size === 0) return;
    setSaving(true);
    const slugs = Array.from(selected);

    // Persist to cookie + localStorage so the SSR home page sees the selection.
    setSelectedSlugs(slugs);

    // If the user is authenticated, also save subscriptions to the database so
    // that restore-session can hydrate the cookie on future sign-ins. Without
    // this, every sign-in clears the selection because getUserSubscriptions()
    // returns [] — the selection was never persisted beyond the browser.
    try {
      const supabase = createSupabaseBrowserClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const res = await fetch("/api/me/subscriptions", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ providerSlugs: slugs }),
        });
        if (!res.ok) {
          // Log the failure so it surfaces in monitoring. Non-fatal: the cookie
          // is already set so the user can browse. Without DB persistence, sign-in
          // from a new device will redirect to onboarding again.
          console.warn("[ProviderSelector] subscription sync failed", res.status);
        }
      }
    } catch {
      // Network error — non-fatal for the same reason as above.
      console.warn("[ProviderSelector] subscription sync error (network)");
    }

    // Hard navigation so the server-rendered home page reads the freshly-written
    // sd_providers cookie. router.push() can serve a stale RSC cache entry for
    // "/" that was prefetched without the cookie, looping back to /onboarding.
    // window.location.href forces a full browser request (same pattern as sign-in).
    window.location.href = redirectTo;
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}
        role="group"
        aria-label="Select your streaming services"
      >
        {providers.map((p) => {
          const isSelected = selected.has(p.slug);
          const style = PROVIDER_STYLES[p.slug] ?? DEFAULT_STYLE;
          return (
            <button
              key={p.slug}
              type="button"
              onClick={() => toggle(p.slug)}
              aria-pressed={isSelected}
              className={[
                "relative flex flex-col items-center gap-3 rounded-xl border-2 p-6 text-center",
                "transition-all duration-150 hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
                isSelected
                  ? `${style.bg} ${style.border}`
                  : "border-gray-700 bg-gray-900 hover:border-gray-500",
              ].join(" ")}
            >
              {isSelected && (
                <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-xs text-white">
                  ✓
                </span>
              )}
              <span className={`text-4xl font-black tracking-tighter ${style.text}`}>
                {p.displayName.substring(0, 1)}
              </span>
              <span className="text-sm font-semibold text-gray-100">{p.displayName}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-8 flex flex-col items-center gap-3">
        <button
          type="button"
          disabled={selected.size === 0 || saving}
          onClick={() => void handleConfirm()}
          className={[
            "w-full max-w-xs rounded-lg px-6 py-3 text-sm font-semibold transition-colors",
            selected.size > 0 && !saving
              ? "bg-blue-600 text-white hover:bg-blue-500"
              : "cursor-not-allowed bg-gray-700 text-gray-500",
          ].join(" ")}
        >
          {saving
            ? "Saving…"
            : selected.size === 0
              ? "Select at least one service"
              : `Browse ${selected.size === providers.length ? "all" : selected.size} service${selected.size !== 1 ? "s" : ""}`}
        </button>
        <p className="text-xs text-gray-500">
          Your selection is saved locally. No account required.
        </p>
      </div>
    </div>
  );
}
