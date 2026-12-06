"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Renders the result of an async page renderer on the client.
 * Used for pages that were server components in the full app.
 */
export function AsyncPage({
  load,
  deps,
}: {
  load: () => Promise<ReactNode>;
  deps: unknown[];
}) {
  const [node, setNode] = useState<ReactNode>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    load()
      .then((n) => alive && setNode(n))
      .catch((e: any) => {
        if (!alive) return;
        const notFound = String(e?.digest ?? e?.message ?? "").includes("NEXT_NOT_FOUND");
        setError(notFound ? "Not found" : (e?.message ?? "Something went wrong"));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  if (error) {
    return (
      <div className="container max-w-7xl py-10 text-sm text-muted-foreground">
        {error}
      </div>
    );
  }

  if (loading && !node) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return <>{node}</>;
}
