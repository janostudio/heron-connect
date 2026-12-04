import type { ReactNode } from 'react';

// highlight wraps every case-insensitive occurrence of `query` in `text` with
// a <mark>, so a search hit visibly shows why it matched. Returns the plain
// string when the query is empty.
//
// Lives here rather than inside the sessions page so the behaviour is testable
// on its own (see highlight.test.tsx) and stays available to any other surface
// that renders a backend search hit (`match_snippet`).
export function highlight(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const lq = q.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(lq); at !== -1; at = lower.indexOf(lq, from)) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="bg-amber-200/70 dark:bg-amber-400/30 text-inherit rounded-sm">
        {text.slice(at, at + q.length)}
      </mark>,
    );
    from = at + q.length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
