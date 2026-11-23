/** Generic empty-state component with an optional action link. */

interface Props {
  heading: string;
  body: string;
  actionHref?: string;
  actionLabel?: string;
}

export function EmptyState({ heading, body, actionHref, actionLabel }: Props) {
  return (
    <div className="flex flex-col items-center gap-4 py-20 text-center">
      <span className="text-5xl" aria-hidden>
        🎬
      </span>
      <h2 className="text-lg font-semibold text-gray-200">{heading}</h2>
      <p className="max-w-md text-sm text-gray-400">{body}</p>
      {actionHref && actionLabel && (
        <a
          href={actionHref}
          className="mt-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
        >
          {actionLabel}
        </a>
      )}
    </div>
  );
}
