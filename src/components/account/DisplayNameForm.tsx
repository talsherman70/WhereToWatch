"use client";

/**
 * DisplayNameForm — inline form for updating the display name on the account page.
 * Calls PATCH /api/me with { displayName: string }.
 */

import { useState } from "react";

interface Props {
  currentName: string;
}

export function DisplayNameForm({ currentName }: Props) {
  const [name, setName] = useState(currentName);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMsg("Display name cannot be empty.");
      return;
    }
    if (trimmed.length > 64) {
      setErrorMsg("Display name must be 64 characters or fewer.");
      return;
    }
    setStatus("saving");
    setErrorMsg(null);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: trimmed }),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        setErrorMsg(body.error ?? "Failed to update display name.");
        setStatus("error");
      } else {
        setName(trimmed);
        setStatus("saved");
        setTimeout(() => setStatus("idle"), 2000);
      }
    } catch {
      setErrorMsg("Network error. Please try again.");
      setStatus("error");
    }
  }

  return (
    <div>
      <p className="text-xs text-gray-500">Display name</p>
      <form onSubmit={(e) => void handleSubmit(e)} className="mt-1 flex items-center gap-2">
        <input
          type="text"
          value={name}
          onChange={(e) => { setName(e.target.value); setStatus("idle"); setErrorMsg(null); }}
          maxLength={64}
          disabled={status === "saving"}
          className="flex-1 rounded-lg border border-gray-700 bg-gray-800 px-3 py-1.5 text-sm text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={status === "saving" || name.trim() === currentName}
          className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {status === "saving" ? "Saving…" : "Save"}
        </button>
      </form>
      {errorMsg && <p className="mt-1 text-xs text-red-400">{errorMsg}</p>}
      {status === "saved" && <p className="mt-1 text-xs text-green-400">Saved.</p>}
    </div>
  );
}
