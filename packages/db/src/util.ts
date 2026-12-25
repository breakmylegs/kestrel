/** Normalise db.execute() results across node-postgres ({rows}) and PGlite ({rows}) drivers. */
export function rows<T = Record<string, unknown>>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  const r = res as { rows?: T[] };
  return r.rows ?? [];
}
