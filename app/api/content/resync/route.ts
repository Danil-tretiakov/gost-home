import { currentEditor, forbidden, sameOrigin } from '../../../../lib/actor';
import { resyncPublishDates } from '../../../../lib/resync';

export const dynamic = 'force-dynamic';

/** Re-applies the automatic Reels schedule (lib/publish-plan.ts). Returns the overdue items marked published and the dates that were changed. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden(req);
  const actor = await currentEditor();
  if (!actor) return forbidden(req);
  try { return Response.json(await resyncPublishDates(actor)); }
  catch { return Response.json({ error: 'Не удалось пересчитать даты' }, { status: 503 }); }
}
