import type { Logger } from "drizzle-orm";

/** Production runs on TiDB and tests run on MariaDB. TiDB refuses a subquery
 * inside JOIN ... ON (error 1105), which MariaDB accepts. */
export function joinSubquery(statement: string): string | null {
  const text = statement.replace(/'(?:[^'\\]|\\.|'')*'/g, "''").replace(/\s+/g, " ").toLowerCase();
  const joins = /\bjoin\b/g;
  for (let join = joins.exec(text); join; join = joins.exec(text)) {
    let depth = 0, on = -1;
    for (let i = join.index + 4; i < text.length; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")") { if (--depth < 0) break; }
      else if (on < 0) { if (depth === 0 && /^\bon\b/.test(text.slice(i, i + 3)) && /[\s`)]/.test(text[i - 1])) on = i; }
      if (on < 0) continue;
      const rest = text.slice(i, i + 9);
      if (depth === 0 && /^ (?:left |right |inner |join |where |group |order |limit |having |for |cross )/.test(rest)) break;
      if (/^\(\s*select\b/.test(rest)) return text.slice(on, on + 160);
    }
  }
  return null;
}

/** Test databases only: a statement that production would refuse fails the test. */
export const tidbGuard: Logger = {
  logQuery(statement) {
    const found = joinSubquery(statement);
    if (found) throw new Error(`TiDB does not support a subquery in ON: ${found}`);
  },
};
