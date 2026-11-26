"use client";

/** Controlled search input that navigates to /search on submit. */

import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

interface Props {
  providerSlugs: string;
  country: string;
}

export function SearchBar({ providerSlugs, country }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(searchParams.get("q") ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = value.trim();
    if (!q) return;
    router.push(
      `/search?q=${encodeURIComponent(q)}&providers=${providerSlugs}&country=${country}`,
    );
  }

  return (
    <form onSubmit={handleSubmit} role="search" className="flex w-full max-w-sm">
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Search or describe what you want to watch…"
        aria-label="Search movies and series"
        className="w-full rounded-l-lg border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      />
      <button
        type="submit"
        aria-label="Search"
        className="rounded-r-lg border border-l-0 border-gray-700 bg-gray-800 px-3 py-2 text-sm text-gray-300 hover:bg-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        🔍
      </button>
    </form>
  );
}
