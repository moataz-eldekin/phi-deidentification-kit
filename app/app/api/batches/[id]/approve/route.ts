import { NextResponse } from "next/server";
import { requireBatchAccess } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { publicBatch } from "@/lib/public";
import { updateBatch } from "@/lib/store";

/**
 * POST /api/batches/[id]/approve {approve: true | false}: the reviewer approves the de-identified
 * text for release (or takes the approval back). Every check must pass first.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/batches/[id]/approve">) {
  const access = await requireBatchAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const { batch, user } = access;
  const body = await readJsonBody(request);
  const result = batch.run.result;
  if (!result) return errorResponse({ title: "Run it first", message: "De-identify the batch before approving it." });
  if (body?.approve !== false) {
    const failing = result.checks.filter((c) => !c.pass);
    if (failing.length) return errorResponse({ title: "Checks still open", message: `Fix these first: ${failing.map((c) => c.label.toLowerCase()).join("; ")}.` });
  }
  const next = await updateBatch(batch.id, (b) => {
    b.approved = body?.approve === false ? undefined : { by: user.name, at: new Date().toISOString(), mode: b.mode };
  });
  return NextResponse.json({ batch: publicBatch(next) });
}
