"use client";

/** Compact header search bar that navigates to /search on submit. */

import { useRouter, useSearchParams } from "next/navigation";
import { Search, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface Props {
  providerSlugs: string;
  country: string;
}

export function SearchBar({ providerSlugs, country }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Uncontrolled input: React never re-renders the DOM value, so programmatic
  // fill() (Playwright) always sticks even if onChange doesn't fire on mobile.
  const initialQ = searchParams.get("q") ?? "";
  const [mode, setMode] = useState<"ai" | "keyword">("ai");
  const inputRef = useRef<HTMLInputElement>(null);

  function navigate() {
    const q = (inputRef.current?.value ?? "").trim();
    if (!q) return;
    router.push(
      `/search?q=${encodeURIComponent(q)}&mode=${mode}&providers=${providerSlugs}&country=${country}`,
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    navigate();
  }

  return (
    // Native GET form as a pre-hydration fallback: if the button is clicked
    // before React attaches its handlers, the browser submits the form natively
    // to /search with the same query params the router.push would use.
    <form
      action="/search"
      method="get"
      onSubmit={handleSubmit}
      role="search"
      className="flex items-center rounded-xl border border-border bg-secondary/50 px-3 py-1.5 transition focus-within:shadow-glow"
    >
      {/* Hidden fields carry providers/country/mode for the native GET fallback */}
      <input type="hidden" name="providers" value={providerSlugs} />
      <input type="hidden" name="country" value={country} />
      <input type="hidden" name="mode" value={mode} />

      {mode === "ai" ? (
        <Sparkles className="mr-2 h-4 w-4 shrink-0 text-ai" aria-hidden="true" />
      ) : (
        <Search className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
      <label htmlFor="header-search" className="sr-only">
        {mode === "ai" ? "Describe what you want to watch" : "Search by title"}
      </label>
      <input
        id="header-search"
        ref={inputRef}
        name="q"
        type="search"
        defaultValue={initialQ}
        placeholder={mode === "ai" ? "Describe a mood or plot…" : "Search titles…"}
        aria-label="Search movies and series"
        className="min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground"
      />
      <button
        type="button"
        onClick={() => setMode((m) => (m === "ai" ? "keyword" : "ai"))}
        className={cn(
          "ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold transition",
          mode === "ai"
            ? "bg-gradient-ai text-primary-foreground"
            : "bg-secondary text-muted-foreground hover:text-foreground",
        )}
        aria-label={`Switch to ${mode === "ai" ? "keyword" : "AI"} mode`}
      >
        {mode === "ai" ? "AI" : "KW"}
      </button>
      <button type="submit" aria-label="Search" className="ml-2 shrink-0 text-muted-foreground hover:text-foreground">
        <Search className="h-4 w-4" aria-hidden="true" />
      </button>
    </form>
  );
}
