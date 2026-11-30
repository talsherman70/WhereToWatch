import type { Metadata } from "next";
import { Instrument_Serif, Manrope } from "next/font/google";
import { cookies } from "next/headers";
import { Toaster } from "sonner";
import "./globals.css";
import { AppHeader } from "../src/components/layout/AppHeader";
import { MobileNav } from "../src/components/layout/MobileNav";
import { Logo } from "../src/components/brand/Logo";
import { ProviderProvider } from "../src/context/providers-context";
import { parseGuestProviderCookie, GUEST_PROVIDERS_COOKIE } from "../src/lib/guest-context";

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-instrument-serif",
  display: "swap",
});

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});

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
    <html lang="en" className={`${instrumentSerif.variable} ${manrope.variable}`}>
      <body className="min-h-screen antialiased">
        <ProviderProvider initialSlugs={selectedSlugs}>
          <AppHeader country="IL" />
          <main id="main-content" className="min-h-[70vh]">
            {children}
          </main>
          <footer className="mt-16 border-t border-border pb-24 md:pb-0">
            <div className="mx-auto grid max-w-7xl gap-6 px-4 py-10 md:grid-cols-[1fr_auto] md:px-8">
              <div>
                <Logo />
                <p className="mt-3 max-w-md text-xs text-muted-foreground">
                  Streaming discovery for Israel.{" "}
                  <a
                    href="https://www.movieofthenight.com/about/api"
                    className="underline hover:text-foreground"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Streaming Availability API by Movie of the Night
                  </a>
                  . Coverage is not exhaustive — Apple TV+ movie data is incomplete.
                </p>
              </div>
              <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
                <a href="/onboarding" className="hover:text-foreground">Services</a>
                <a href="/search" className="hover:text-foreground">Search</a>
                <a href="/watchlist" className="hover:text-foreground">Watchlist</a>
                <a href="/account" className="hover:text-foreground">Account</a>
              </nav>
            </div>
          </footer>
          <MobileNav />
        </ProviderProvider>
        <Toaster richColors position="bottom-right" />
      </body>
    </html>
  );
}
