"use client";

/**
 * Root error boundary.
 *
 * Catches unhandled errors thrown by page components. The root layout
 * (AppHeader, nav) is preserved — only the page content segment is replaced.
 *
 * Next.js App Router error.tsx docs:
 *   https://nextjs.org/docs/app/api-reference/file-conventions/error
 */

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-20 text-center">
      <h1 className="text-xl font-bold text-gray-100">Something went wrong</h1>
      <p className="text-sm text-gray-400">
        We couldn&apos;t load this page. This may be a temporary issue.
      </p>
      <button
        onClick={reset}
        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500"
      >
        Try again
      </button>
    </div>
  );
}
