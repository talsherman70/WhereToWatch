import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { AppHeader } from "../src/components/layout/AppHeader";
import { ProviderProvider } from "../src/context/providers-context";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../src/lib/guest-context";

export const metadata: Metadata = {
  title: "WhereToWatch — Streaming Discovery for Israel",
  description:
    "Discover movies and TV shows available on your streaming subscriptions in Israel.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const cookieStore = await cookies();
  const rawProviders = cookieStore.get(GUEST_PROVIDERS_COOKIE)?.value;
  const selectedSlugs = parseGuestProviderCookie(rawProviders);

  return (
    <html lang="en">
      <body className="min-h-screen bg-gray-950 text-gray-100 antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-white"
        >
          Skip to main content
        </a>
        <ProviderProvider initialSlugs={selectedSlugs}>
          <AppHeader selectedSlugs={selectedSlugs} country="IL" />
          <main id="main-content" className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
            {children}
          </main>
        </ProviderProvider>
        <footer className="mt-auto border-t border-gray-800 px-6 py-4 text-center text-xs text-gray-500">
          <p>
            <a
              href="https://www.movieofthenight.com/about/api"
              className="underline hover:text-gray-300"
              target="_blank"
              rel="noopener noreferrer"
            >
              Streaming Availability API by Movie of the Night
            </a>
            . Coverage is not exhaustive — Apple TV+ movie data is incomplete.
          </p>
        </footer>
      </body>
    </html>
  );
}
