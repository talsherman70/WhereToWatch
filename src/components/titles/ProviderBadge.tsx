import { cn } from "@/lib/utils";

/** Map real provider slugs (netflix, prime, apple, hbo) to display info */
const PROVIDER_DISPLAY: Record<string, { label: string; short: string; bg: string }> = {
  netflix: { label: "Netflix",   short: "N", bg: "bg-provider-netflix" },
  prime:   { label: "Prime",     short: "P", bg: "bg-provider-prime" },
  apple:   { label: "Apple TV+", short: "A", bg: "bg-provider-appletv" },
  hbo:     { label: "Max",       short: "M", bg: "bg-provider-hbomax" },
};

const FALLBACK = { label: "Unknown", short: "?", bg: "bg-secondary" };

export function ProviderGlyph({
  slug,
  size = "sm",
  className,
}: {
  slug: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const info = PROVIDER_DISPLAY[slug] ?? FALLBACK;
  const sz =
    size === "lg" ? "h-12 w-12 text-xl" : size === "md" ? "h-8 w-8 text-sm" : "h-5 w-5 text-[10px]";
  return (
    <span
      title={info.label}
      className={cn(
        "grid shrink-0 place-items-center rounded-md font-extrabold text-background",
        info.bg,
        sz,
        className,
      )}
    >
      {info.short}
      <span className="sr-only">{info.label}</span>
    </span>
  );
}

export function ProviderStack({ slugs }: { slugs: string[] }) {
  return (
    <span className="flex -space-x-1">
      {slugs.map((slug) => (
        <ProviderGlyph key={slug} slug={slug} className="ring-2 ring-background" />
      ))}
    </span>
  );
}
