/** Generic empty-state component with an optional action link. */

import Link from "next/link";
import { Button } from "./button";

interface Props {
  heading: string;
  body: string;
  actionHref?: string;
  actionLabel?: string;
}

export function EmptyState({ heading, body, actionHref, actionLabel }: Props) {
  return (
    <div className="flex flex-col items-center gap-4 py-20 text-center">
      <span className="text-5xl" aria-hidden="true">
        🎬
      </span>
      <h2 className="text-lg font-semibold">{heading}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{body}</p>
      {actionHref && actionLabel && (
        <Button asChild className="mt-2">
          <Link href={actionHref}>{actionLabel}</Link>
        </Button>
      )}
    </div>
  );
}
