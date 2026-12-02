import { ensureUser, INITIAL_BALANCE } from "@/lib/balance";
import { rankForUser } from "@/lib/profile";
import { getViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

/**
 * GET → { rank, points } — the signed-in user's rank, the same one their
 * profile shows (rankForUser: Ember balance + per-handle overrides), and the
 * Ember balance it comes from, for the Arena's "Your rank" badge and
 * next-rank bar (app/duel/page.tsx). The `users` row is ensured first so a new
 * account reads its starting balance (Bronze III), like GET /api/balance.
 */
export async function GET() {
  const userId = (await getViewer())?.userId;
  if (!userId) return Response.json({ error: "Not signed in" }, { status: 401 });

  const user = await ensureUser(userId);
  return Response.json({ rank: await rankForUser(userId), points: user?.balance ?? INITIAL_BALANCE });
}
