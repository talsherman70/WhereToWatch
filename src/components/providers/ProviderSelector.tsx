"use client";

/**
 * ProviderSelector — onboarding card grid for selecting streaming providers.
 *
 * Renders a card per provider. Cards toggle on click/tap.
 * Requires at least one selection before the CTA button is enabled (FR-001).
 */

import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useProviders } from "../../context/providers-context";
import { createSupabaseBrowserClient } from "../../lib/supabase/client";

export interface ProviderOption {
  id: string;
  slug: string;
  displayName: string;
  coverageNote: string | null;
}

const PROVIDER_BG: Record<string, string> = {
  netflix: "bg-provider-netflix/20 border-provider-netflix/60 text-provider-netflix",
  prime: "bg-provider-prime/20 border-provider-prime/60 text-provider-prime",
  apple: "bg-provider-appletv/20 border-provider-appletv/60 text-provider-appletv",
  hbo: "bg-provider-hbomax/20 border-provider-hbomax/60 text-provider-hbomax",
};

interface Props {
  providers: ProviderOption[];
  preSelectedSlugs?: string[];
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

    setSelectedSlugs(slugs);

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
          console.warn("[ProviderSelector] subscription sync failed", res.status);
        }
      }
    } catch {
      console.warn("[ProviderSelector] subscription sync error (network)");
    }

    window.location.href = redirectTo;
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}
        role="group"
        aria-label="Select your streaming services"
      >
        {providers.map((p) => {
          const isSelected = selected.has(p.slug);
          return (
            <button
              key={p.slug}
              type="button"
              onClick={() => toggle(p.slug)}
              aria-pressed={isSelected}
              className={cn(
                "relative flex flex-col items-center gap-3 rounded-2xl border-2 p-6 text-center transition-all duration-150 hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected
                  ? (PROVIDER_BG[p.slug] ?? "bg-primary/20 border-primary/60")
                  : "border-border bg-card hover:border-primary/40",
              )}
            >
              {isSelected && (
                <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="h-3 w-3" aria-hidden="true" />
                </span>
              )}
              <span className={cn(
                "text-4xl font-black tracking-tighter",
                isSelected
                  ? (PROVIDER_BG[p.slug]?.split(" ")[2] ?? "text-primary")
                  : "text-muted-foreground",
              )}>
                {p.displayName.substring(0, 1)}
              </span>
              <span className="text-sm font-semibold">{p.displayName}</span>
              {p.coverageNote && (
                <p className="mt-1 text-[10px] text-muted-foreground leading-snug">{p.coverageNote}</p>
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-10 flex flex-col items-center gap-3">
        <Button
          size="lg"
          disabled={selected.size === 0 || saving}
          onClick={() => void handleConfirm()}
          className="w-full max-w-xs"
        >
          {saving
            ? "Saving…"
            : selected.size === 0
              ? "Select at least one service"
              : `Browse ${selected.size === providers.length ? "all" : selected.size} service${selected.size !== 1 ? "s" : ""}`}
        </Button>
        <p className="text-xs text-muted-foreground">
          Your selection is saved locally. No account required.
        </p>
      </div>
    </div>
  );
}
