/**
 * AvailabilityBadge — small coloured pill showing a provider name and
 * an optional stale indicator.
 */

const PROVIDER_COLORS: Record<string, string> = {
  netflix: "bg-red-900/60 text-red-300 border-red-700",
  prime: "bg-cyan-900/60 text-cyan-300 border-cyan-700",
  apple: "bg-blue-900/60 text-blue-300 border-blue-700",
  hbo: "bg-purple-900/60 text-purple-300 border-purple-700",
};

const DEFAULT_COLOR = "bg-gray-800 text-gray-300 border-gray-700";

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
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium ${color}`}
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
