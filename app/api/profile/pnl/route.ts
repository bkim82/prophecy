import { pnlSeriesFor } from "@/lib/match";
import { getViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

/**
 * GET → { points: { at, pnl }[], now } — the signed-in user's settled-round
 * P&L over the last 30 days (pnlSeriesFor), which the own profile's P&L chart
 * polls so new rounds show up without a reload. Viewer-scoped through
 * getViewer(); never takes a user id.
 */
export async function GET() {
  const userId = (await getViewer())?.userId;
  if (!userId) return Response.json({ error: "Not signed in" }, { status: 401 });

  const now = Date.now();
  return Response.json({ points: await pnlSeriesFor(userId, now), now }, { headers: { "Cache-Control": "no-store" } });
}
