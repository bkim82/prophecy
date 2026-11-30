import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

type Db = ReturnType<typeof drizzle<typeof schema>>;

let _db: Db | null = null;

/**
 * Local-only stand-in used when DATABASE_URL is unset outside production. Any
 * query chain resolves to no rows (`undefined` for findFirst), so pages render
 * their empty states without errors. Writes are silently dropped.
 */
function noDb(): Db {
  const make = (path: string[]): unknown =>
    new Proxy(function () {}, {
      get(_, prop) {
        if (typeof prop === "symbol") return undefined;
        if (prop === "then") {
          const empty = path.includes("findFirst") ? undefined : [];
          return (resolve: (v: unknown) => void) => resolve(empty);
        }
        return make([...path, prop]);
      },
      apply: () => make(path),
    });
  console.warn("[db] DATABASE_URL not set — running locally with no database (reads are empty, writes are dropped).");
  return make([]) as Db;
}

/** False when running locally with no DATABASE_URL (getDb() is the no-op stand-in; writes are dropped). */
export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL) || process.env.NODE_ENV === "production";
}

export function getDb() {
  if (!_db) {
    if (!hasDatabase()) {
      _db = noDb();
    } else {
      const sql = neon(process.env.DATABASE_URL!);
      _db = drizzle(sql, { schema });
    }
  }
  return _db;
}
