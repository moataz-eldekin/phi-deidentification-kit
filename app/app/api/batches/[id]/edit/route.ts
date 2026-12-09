import { NextResponse } from "next/server";
import { requireBatchAccess } from "@/lib/auth";
import { CATEGORIES } from "@/lib/extract";
import { errorResponse, readJsonBody } from "@/lib/http";
import { recompute } from "@/lib/pipeline";
import { publicBatch } from "@/lib/public";
import { updateBatch } from "@/lib/store";
import type { Category } from "@/lib/types";

/**
 * POST /api/batches/[id]/edit: one reviewer change, then plain code runs again (free).
 *   {action: "keep", span, reason?}      this text is not an identifier: leave it as written
 *   {action: "unkeep", span}             remove it again
 *   {action: "add", doc, start, end, category}   remove text the app missed
 *   {action: "remove-add", doc, start, end}      undo an addition
 *   {action: "accept" | "reject", suggestion}    answer an M1 leak review suggestion
 *   {action: "mode", mode: "tags" | "surrogates"}
 * Any change clears an approval.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/batches/[id]/edit">) {
  const access = await requireBatchAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const { batch, user } = access;
  const result = batch.run.result;
  if (batch.run.status === "running") return errorResponse({ title: "Still running", message: "Wait for the run to finish." }, 409);
  if (!result) return errorResponse({ title: "Run it first", message: "De-identify the batch before changing it." });
  const body = (await readJsonBody(request)) ?? {};
  const now = new Date().toISOString();
  const span = result.spans.find((s) => s.id === body.span);
  const suggestion = result.suggestions.find((s) => s.id === body.suggestion);

  let error: string | undefined;
  const next = await updateBatch(batch.id, (b) => {
    switch (body.action) {
      case "keep":
        if (!span) return void (error = "That span no longer exists.");
        b.edits.keep = b.edits.keep.filter((k) => !(k.doc === span.doc && k.start === span.start && k.end === span.end));
        b.edits.keep.push({ doc: span.doc, start: span.start, end: span.end, text: span.text, by: user.name, at: now, reason: String(body.reason ?? "").slice(0, 200) || undefined });
        break;
      case "unkeep":
        if (!span) return void (error = "That span no longer exists.");
        b.edits.keep = b.edits.keep.filter((k) => !(k.doc === span.doc && span.start < k.end && span.end > k.start));
        break;
      case "add": {
        const doc = b.docs.find((d) => d.id === body.doc);
        const start = Number(body.start);
        const end = Number(body.end);
        const category = body.category as Category;
        if (!doc || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > doc.text.length || end - start < 1 || end - start > 300) return void (error = "Select the text to remove first.");
        if (!CATEGORIES.includes(category)) return void (error = "Pick what kind of identifier it is.");
        b.edits.add.push({ doc: doc.id, start, end, text: doc.text.slice(start, end), category, source: "reviewer", by: user.name, at: now });
        break;
      }
      case "remove-add":
        b.edits.add = b.edits.add.filter((a) => !(a.doc === body.doc && a.start === Number(body.start) && a.end === Number(body.end)));
        break;
      case "accept":
      case "reject": {
        const s = b.run.result!.suggestions.find((x) => x.id === suggestion?.id);
        if (!s) return void (error = "That suggestion no longer exists.");
        s.status = body.action === "accept" ? "accepted" : "rejected";
        if (body.action === "accept" && s.start !== undefined && s.end !== undefined) {
          const doc = b.docs.find((d) => d.id === s.doc)!;
          b.edits.add.push({ doc: s.doc, start: s.start, end: s.end, text: doc.text.slice(s.start, s.end), category: s.category, source: "m1", by: user.name, at: now });
        }
        if (body.action === "reject") b.edits.add = b.edits.add.filter((a) => !(a.source === "m1" && a.doc === s.doc && a.start === s.start && a.end === s.end));
        break;
      }
      case "mode":
        b.mode = body.mode === "surrogates" ? "surrogates" : "tags";
        break;
      default:
        return void (error = "Unknown change.");
    }
    b.run.result = recompute(b);
    b.approved = undefined;
  });
  if (error) return errorResponse({ title: "Could not change it", message: error });
  return NextResponse.json({ batch: publicBatch(next) });
}
