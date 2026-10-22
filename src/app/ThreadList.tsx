"use client";

import { useEffect, useRef, useState } from "react";
import type { ThreadCursor, ThreadRow } from "./threads";
import { label } from "./ui";

export function ThreadList({
  initial,
  pageSize,
  more,
  base,
}: {
  initial: ThreadRow[];
  pageSize: number;
  more: (after: ThreadCursor) => Promise<ThreadRow[]>;
  base: string;
}) {
  const [loaded, setLoaded] = useState<ThreadRow[]>([]);
  const [done, setDone] = useState(initial.length < pageSize);
  const [error, setError] = useState(false);
  const loading = useRef(false);
  const end = useRef<HTMLLIElement>(null);

  // A refresh can move a loaded thread into the first page; show each thread once.
  const seen = new Set<string>();
  const rows = [...initial, ...loaded].filter((t) => !seen.has(t.id) && seen.add(t.id));
  const last = rows.at(-1)?.cursor;

  useEffect(() => {
    if (done || error || !last || !end.current) return;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e?.isIntersecting || loading.current) return;
      loading.current = true;
      try {
        const page = await more(last);
        setLoaded((l) => [...l, ...page]);
        if (page.length < pageSize) setDone(true);
      } catch {
        setError(true);
      } finally {
        loading.current = false;
      }
    }, { rootMargin: "400px" });
    io.observe(end.current);
    return () => io.disconnect();
  }, [last, done, error, more, pageSize]);

  return (
    <ul className="rows thread-list">
      {rows.map((t) => (
        <li key={t.id}>
          <div className="grow">
            <a className="title" href={`/inbox/${t.id}?from=${encodeURIComponent(base)}`}>{t.subject || "(no subject)"}</a>
            <span className="muted small">{t.inbox}</span>
          </div>
          {t.intent && <span className="tag">{label(t.intent)}</span>}
          {t.needsReply && <span className="tag tag-red">Needs reply</span>}
          {t.draft === "ready" ? <span className="tag tag-ok">Draft ready</span> : t.draft === "drafting" ? <span className="tag tag-warn">Drafting</span> : null}
          <span className="num muted small">{t.when}</span>
        </li>
      ))}
      {!done && (
        <li ref={end} className="muted small list-end" aria-live="polite">
          {error ? (
            <button type="button" className="btn-quiet" onClick={() => setError(false)}>Couldn&apos;t load more. Try again</button>
          ) : (
            "Loading more…"
          )}
        </li>
      )}
    </ul>
  );
}
