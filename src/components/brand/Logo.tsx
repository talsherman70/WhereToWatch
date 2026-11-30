import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("h-7 w-7", className)}>
      <rect width="32" height="32" rx="8" className="fill-secondary" />
      <circle cx="16" cy="16" r="9" fill="none" strokeWidth="2.4" className="stroke-primary" />
      <path d="M14 11.5v9l7-4.5z" className="fill-primary" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark />
      <span className="font-display text-2xl leading-none tracking-tight">
        Where<span className="italic text-primary">To</span>Watch
      </span>
    </span>
  );
}
