import { NextResponse } from "next/server";
import { requireBatchAccess } from "@/lib/auth";
import { publicBatch } from "@/lib/public";
import { deleteBatch } from "@/lib/store";

/** GET /api/batches/[id]: the batch (polled while a run is in progress). */
export async function GET(_request: Request, ctx: RouteContext<"/api/batches/[id]">) {
  const access = await requireBatchAccess((await ctx.params).id);
  if (access instanceof NextResponse) return access;
  return NextResponse.json({ batch: publicBatch(access.batch) });
}

/** DELETE /api/batches/[id]: removes the batch and its original text from data/. Owner only. */
export async function DELETE(_request: Request, ctx: RouteContext<"/api/batches/[id]">) {
  const access = await requireBatchAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  await deleteBatch(access.batch.id);
  return new NextResponse(null, { status: 204 });
}
