"use client";

/**
 * ProviderContext — React context for the guest's selected streaming providers.
 *
 * Initialized from the sd_providers cookie (set server-side).
 * Client-side writes update both the cookie and localStorage for durability.
 *
 * Authenticated users' providers come from /api/me; they are passed in as
 * initialSlugs after the server fetches them from the DB.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  GUEST_PROVIDERS_COOKIE,
  GUEST_PROVIDERS_MAX_AGE,
  serializeGuestProviderCookie,
} from "../lib/guest-context";

interface ProviderContextValue {
  selectedSlugs: string[];
  setSelectedSlugs: (slugs: string[]) => void;
  isReady: boolean; // false before hydration on client
}

const ProviderContext = createContext<ProviderContextValue>({
  selectedSlugs: [],
  setSelectedSlugs: () => undefined,
  isReady: false,
});

export function ProviderProvider({
  children,
  initialSlugs,
}: {
  children: React.ReactNode;
  initialSlugs: string[];
}) {
  const [selectedSlugs, setSelectedSlugsState] = useState<string[]>(initialSlugs);
  const [isReady, setIsReady] = useState(false);

  // After hydration, check localStorage for a potentially fresher value
  useEffect(() => {
    const stored = localStorage.getItem(GUEST_PROVIDERS_COOKIE);
    if (stored) {
      const fromStorage = stored
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (fromStorage.length > 0 && initialSlugs.length === 0) {
        setSelectedSlugsState(fromStorage);
      }
    }
    setIsReady(true);
  }, [initialSlugs.length]);

  const setSelectedSlugs = useCallback((slugs: string[]) => {
    setSelectedSlugsState(slugs);
    // Persist to cookie (for SSR) and localStorage (for JS reads)
    const value = serializeGuestProviderCookie(slugs);
    document.cookie = `${GUEST_PROVIDERS_COOKIE}=${value};path=/;max-age=${GUEST_PROVIDERS_MAX_AGE};SameSite=Lax`;
    localStorage.setItem(GUEST_PROVIDERS_COOKIE, value);
  }, []);

  return (
    <ProviderContext.Provider value={{ selectedSlugs, setSelectedSlugs, isReady }}>
      {children}
    </ProviderContext.Provider>
  );
}

export function useProviders() {
  return useContext(ProviderContext);
}
