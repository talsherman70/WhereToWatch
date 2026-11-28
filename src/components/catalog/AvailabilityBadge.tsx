/**
 * AvailabilityBadge — small coloured pill showing a provider name and
 * an optional stale indicator.
 *
 * Used in legacy TitleCard; prefer ProviderGlyph for new UIs.
 */

import { cn } from "@/lib/utils";

const PROVIDER_COLORS: Record<string, string> = {
  netflix: "bg-provider-netflix/20 text-provider-netflix border-provider-netflix/40",
  prime: "bg-provider-prime/20 text-provider-prime border-provider-prime/40",
  apple: "bg-provider-appletv/20 text-provider-appletv border-provider-appletv/40",
  hbo: "bg-provider-hbomax/20 text-provider-hbomax border-provider-hbomax/40",
};

const DEFAULT_COLOR = "bg-secondary text-secondary-foreground border-border";

interface Props {
  providerSlug: string;
  displayName: string;
  status: "VERIFIED" | "STALE";
  warning?: string;
}

export function AvailabilityBadge({ providerSlug, displayName, status, warning }: Props) {
  const color = PROVIDER_COLORS[providerSlug] ?? DEFAULT_COLOR;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium",
        color,
      )}
      title={warning}
    >
      {displayName}
      {status === "STALE" && (
        <span className="text-amber-400" aria-label="Availability may be outdated">
          ⚠
        </span>
      )}
    </span>
  );
}
