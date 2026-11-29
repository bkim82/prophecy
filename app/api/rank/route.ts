import { rankForUser } from "@/lib/profile";
import { getViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

/**
 * GET → { rank } — the signed-in user's rank, the same one their profile
 * shows (rankForUser: stub + per-handle overrides), for the beta-mode Arena's
 * "Your rank" badge (app/duel/page.tsx).
 */
export async function GET() {
  const userId = (await getViewer())?.userId;
  if (!userId) return Response.json({ error: "Not signed in" }, { status: 401 });

  return Response.json({ rank: await rankForUser(userId) });
}
