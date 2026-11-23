import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Notice | WhereToWatch",
  description: "How WhereToWatch collects and uses your data.",
};

export default function PrivacyPage() {
  return (
    <main className="max-w-2xl mx-auto py-10 px-4">
      <h1 className="text-3xl font-bold mb-2">Privacy &amp; Data Notice</h1>
      <p className="text-sm text-gray-500 mb-8">Last updated: November 2026</p>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">What we collect</h2>
        <p className="text-gray-700 mb-3">
          We collect interaction signals <strong>only when you give explicit consent</strong>.
          These include:
        </p>
        <ul className="list-disc list-inside text-gray-700 space-y-1 mb-3">
          <li>Which titles you view, watchlist, mark as watched, or hide</li>
          <li>Ratings you submit (1–5 stars)</li>
          <li>Anonymized search metadata (query length, search mode — not the query text itself)</li>
          <li>Which recommendation sections you click</li>
        </ul>
        <p className="text-gray-700">
          We do <strong>not</strong> collect: raw search queries, your watch history on external
          providers, location data, or any data while tracking consent is off.
        </p>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">How we use it</h2>
        <p className="text-gray-700">
          Collected data is used exclusively to generate personalized recommendations within this
          app. It is never sold, shared with third parties, or used for advertising.
        </p>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">Retention</h2>
        <ul className="list-disc list-inside text-gray-700 space-y-1">
          <li>Interaction events are retained for 90 days, then deleted automatically.</li>
          <li>Your ratings and watchlist are kept until you delete them or close your account.</li>
          <li>Account deletion removes all your personal data immediately.</li>
        </ul>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">Your controls</h2>
        <ul className="list-disc list-inside text-gray-700 space-y-1">
          <li>
            You can enable or disable tracking at any time in Account Settings. Disabling stops new
            event collection immediately.
          </li>
          <li>You can delete individual ratings or watchlist entries from any title page.</li>
          <li>You can delete your account and all associated data from Account Settings.</li>
        </ul>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">Guest users</h2>
        <p className="text-gray-700">
          Guest users are identified by an anonymous session ID generated randomly and stored in
          your browser. No account or personal information is linked to guest events. Guest session
          data is not retained beyond the browser session unless you create an account.
        </p>
      </section>

      <p className="text-sm text-gray-500">
        Questions?{" "}
        <Link href="/" className="underline hover:text-gray-700">
          Return to home
        </Link>
        .
      </p>
    </main>
  );
}
