import { after, NextResponse } from "next/server";
import { requireBatchAccess } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { claimRun, runBatch } from "@/lib/pipeline";
import { publicBatch } from "@/lib/public";
import { getBatch } from "@/lib/store";

export const maxDuration = 300;

/**
 * POST /api/batches/[id]/run: find the identifiers (patterns + Text to JSON), write both outputs,
 * run the leak checks and the M1 leak review. Text already read is not paid for again.
 * Returns at once; the page polls GET /api/batches/[id]. Owner only. 409 while a run is going.
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/batches/[id]/run">) {
  const access = await requireBatchAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  if (!(await claimRun(access.batch.id))) return errorResponse({ title: "Already running", message: "This batch is already being de-identified." }, 409);
  after(() => runBatch(access.batch.id));
  return NextResponse.json({ batch: publicBatch((await getBatch(access.batch.id))!) });
}
