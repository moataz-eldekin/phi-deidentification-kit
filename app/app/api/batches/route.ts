import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { isDemoMode, MAX_DOCS, MAX_TOTAL_CHARS, MAX_UPLOAD_BYTES } from "@/lib/config";
import { errorResponse } from "@/lib/http";
import { loadSample } from "@/lib/samples";
import { getProvider, saveBatch } from "@/lib/store";
import type { Batch, Doc, Mode } from "@/lib/types";

/**
 * POST /api/batches: add documents to de-identify (reviewers only).
 *   JSON {sample: "<slug>"}                 loads a sample note from test-data/notes/
 *   JSON {text, title?, mode?}              one pasted document
 *   multipart: file (one or more .txt/.md/.csv/.vtt) + title?, mode?
 * Nothing is sent to Sully until the reviewer clicks De-identify.
 */
export async function POST(request: Request) {
  const user = await requireApiUser("provider");
  if (user instanceof NextResponse) return user;
  const provider = await getProvider(user.id);
  if (!provider) return errorResponse({ title: "Not allowed", message: "Only reviewers can add documents." }, 403);

  let fields: Record<string, unknown> = {};
  let docs: Doc[] = [];
  let sample: string | undefined;
  let sourceName = "";
  const type = request.headers.get("content-type") ?? "";
  const clean = (s: string) => s.replace(/\r\n/g, "\n").normalize("NFC");

  try {
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
      const files = form.getAll("file").filter((f): f is File => typeof f !== "string" && f.size > 0);
      if (!files.length) return errorResponse({ title: "No file", message: "Choose a file first." });
      if (files.length > MAX_DOCS) return errorResponse({ title: "Too many files", message: `Add at most ${MAX_DOCS} documents to one batch.` });
      if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) return errorResponse({ title: "Files too large", message: `Uploads can be at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` });
      for (const f of files) {
        if (!/\.(txt|md|csv|vtt|srt|json)$/i.test(f.name) && !f.type.startsWith("text/")) return errorResponse({ title: "Text files only", message: `${f.name} is not a text file. Save the document as .txt first.` });
        docs.push({ id: `d${docs.length + 1}`, name: f.name.slice(0, 120), text: clean(await f.text()) });
      }
      sourceName = files.map((f) => f.name).join(", ").slice(0, 160);
    } else {
      fields = ((await request.json().catch(() => null)) as Record<string, unknown>) ?? {};
      if (typeof fields.sample === "string") {
        const loaded = await loadSample(fields.sample);
        if (!loaded) return errorResponse({ title: "Not found", message: "That sample does not exist." }, 404);
        docs = [{ id: "d1", name: `${loaded.sample.title}.txt`, text: clean(loaded.text) }];
        sample = loaded.sample.slug;
        sourceName = `Sample: ${loaded.sample.title}`;
        fields.title = loaded.sample.title;
      } else {
        const text = clean(String(fields.text ?? "")).trim();
        if (text.length < 20) return errorResponse({ title: "Check the form", message: "Paste a document (at least a few words), or upload a file." });
        docs = [{ id: "d1", name: "Pasted text", text }];
        sourceName = "Pasted text";
      }
    }
  } catch (err) {
    return errorResponse({ title: "Could not read the file", message: err instanceof Error ? err.message : String(err) });
  }

  if (docs.some((d) => !d.text.trim())) return errorResponse({ title: "Empty document", message: "One of the documents has no text." });
  if (docs.reduce((n, d) => n + d.text.length, 0) > MAX_TOTAL_CHARS) return errorResponse({ title: "Too long", message: `A batch can have at most ${MAX_TOTAL_CHARS.toLocaleString()} characters.` });

  const now = new Date().toISOString();
  const mode: Mode = fields.mode === "surrogates" ? "surrogates" : "tags";
  const batch: Batch = {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    demo: isDemoMode(),
    provider: { id: provider.id, name: provider.name, credentials: provider.credentials, specialty: provider.specialty },
    title: String(fields.title ?? "").trim().slice(0, 120) || (docs.length === 1 ? docs[0].name : `${docs.length} documents`),
    docs,
    mode,
    sample,
    sourceName,
    run: { status: "idle" },
    edits: { add: [], keep: [] },
    calls: [],
  };
  await saveBatch(batch);
  return NextResponse.json({ id: batch.id }, { status: 201 });
}
