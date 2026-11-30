import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="font-display text-6xl">404</h1>
      <p className="text-muted-foreground">This page could not be found.</p>
      <Link
        href="/"
        className="rounded-full bg-foreground px-5 py-2 text-sm font-semibold text-background hover:bg-primary"
      >
        Go home
      </Link>
    </div>
  );
}
