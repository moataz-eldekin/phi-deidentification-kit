import { NextResponse } from "next/server";
import { requireBatchAccess } from "@/lib/auth";
import { errorResponse } from "@/lib/http";

/**
 * GET /api/batches/[id]/export?what=text|report|key
 *   text    the de-identified documents (approved batches only), one after another
 *   report  JSON: what was removed, by category, position and source. No original text.
 *   key     JSON: what each tag stands for. This re-identifies the data: keep it apart from the output.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/batches/[id]/export">) {
  const access = await requireBatchAccess((await ctx.params).id);
  if (access instanceof NextResponse) return access;
  const { batch } = access;
  const result = batch.run.result;
  if (!result) return errorResponse({ title: "Run it first", message: "Nothing to download yet." });
  const what = new URL(request.url).searchParams.get("what") ?? "text";
  const slug = batch.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "batch";

  if (what === "text") {
    if (!batch.approved) return errorResponse({ title: "Not approved", message: "Approve the batch for release before downloading the text." }, 403);
    const outputs = result.outputs[batch.approved.mode];
    const body = outputs.map((o) => (outputs.length > 1 ? `===== ${label(batch.docs.findIndex((d) => d.id === o.doc))} =====\n${o.text}` : o.text)).join("\n\n");
    return download(body, `${slug}-deidentified.txt`, "text/plain");
  }
  if (what === "report") {
    const report = {
      batch: batch.id,
      approved: batch.approved ?? null,
      mode: batch.mode,
      documents: batch.docs.map((d, i) => ({ id: d.id, label: label(i), characters: d.text.length })),
      removed: result.spans.filter((s) => !s.kept).map((s) => ({ doc: s.doc, start: s.start, end: s.end, category: s.category, person: s.person ?? null, found_by: s.sources, replaced_with: result.key.replacements[s.entity]?.tag ?? null })),
      kept_by_reviewer: result.spans.filter((s) => s.kept).map((s) => ({ doc: s.doc, start: s.start, end: s.end, category: s.category, reason: s.kept?.reason ?? null, by: s.kept?.by })),
      checks: result.checks.map(({ id, label, pass, detail }) => ({ id, label, pass, detail })),
      leak_review: result.suggestions.map((s) => ({ doc: s.doc, category: s.category, status: s.status, reason: s.reason })),
    };
    return download(JSON.stringify(report, null, 2), `${slug}-report.json`, "application/json");
  }
  if (what === "key") {
    const originals: Record<string, string[]> = {};
    for (const s of result.spans) {
      if (s.kept) continue;
      const list = (originals[s.entity] ??= []);
      if (!list.includes(s.text)) list.push(s.text);
    }
    const key = {
      warning: "This file re-identifies the data. Store it apart from the de-identified text, with access limited to people allowed to see PHI.",
      date_shift_days: result.key.dateShiftDays,
      entries: Object.entries(result.key.replacements).map(([entity, r]) => ({ tag: r.tag, realistic: r.surrogate, category: r.category, original: originals[entity] ?? [] })),
    };
    return download(JSON.stringify(key, null, 2), `${slug}-KEY-contains-PHI.json`, "application/json");
  }
  return errorResponse({ title: "Unknown download", message: "Use what=text, report or key." });
}

const label = (i: number) => `Document ${i + 1}`;

function download(body: string, name: string, type: string) {
  return new NextResponse(body, { headers: { "Content-Type": `${type}; charset=utf-8`, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
}
