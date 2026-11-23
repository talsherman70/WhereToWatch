"use client";

/**
 * ProviderSelector — onboarding card grid for selecting streaming providers.
 *
 * Renders a card per provider. Cards toggle on click/tap.
 * Requires at least one selection before the CTA button is enabled (FR-001).
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useProviders } from "../../context/providers-context";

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
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set(preSelectedSlugs));

  function toggle(slug: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  function handleConfirm() {
    if (selected.size === 0) return;
    setSelectedSlugs(Array.from(selected));
    router.push(redirectTo);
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
          disabled={selected.size === 0}
          onClick={handleConfirm}
          className={[
            "w-full max-w-xs rounded-lg px-6 py-3 text-sm font-semibold transition-colors",
            selected.size > 0
              ? "bg-blue-600 text-white hover:bg-blue-500"
              : "cursor-not-allowed bg-gray-700 text-gray-500",
          ].join(" ")}
        >
          {selected.size === 0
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
