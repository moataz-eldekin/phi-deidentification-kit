/**
 * The whole pipeline for one batch of documents:
 *   1. plain-code patterns find identifiers with a fixed shape (phones, dates, emails, IDs, ZIPs)
 *   2. Sully Text to JSON lists the rest (names, places, facilities, spoken numbers), one
 *      request per document, cached by a hash of the text
 *   3. plain code finds every place each one appears, in every document, keeps clinical words,
 *      merges overlaps and links the same person or number across documents
 *   4. plain code writes the output twice: with tags, and with realistic stand-ins
 *   5. plain-code leak checks on the output
 *   6. Sully M1 reads the tagged output (never the original) and lists anything that could still
 *      identify someone; plain code checks each quote; the reviewer accepts or rejects each one
 *
 * The reviewer then approves the batch for release. Never runs twice at once for the same batch,
 * and never retries a billable request.
 */
import { runChecks } from "./checks";
import { isDemoMode, PARALLEL_CHUNKS } from "./config";
import { toAppError } from "./errors";
import { chunkDocs, extractChunk, IDENTIFIER_SCHEMA, readIdentifiers, type Chunk, type RawIdentifier } from "./extract";
import { findPatterns } from "./patterns";
import { buildKey, render, renderContext } from "./replace";
import { callReview, readSuggestions, reviewRequest } from "./review";
import { demoResults } from "./samples";
import { buildSpans } from "./spans";
import { demoCall, SullyError, TEXT_TO_JSON_PATH } from "./sully";
import { getBatch, updateBatch } from "./store";
import type { ApiCall, Batch, Mode, Output, Result, Suggestion } from "./types";

const STALE_MS = 10 * 60_000;

/** Marks the batch as running. Returns false if a run is already in progress. */
export async function claimRun(id: string): Promise<boolean> {
  let claimed = false;
  await updateBatch(id, (b) => {
    const running = b.run.status === "running" && b.run.startedAt && Date.now() - new Date(b.run.startedAt).getTime() < STALE_MS;
    if (running) return;
    b.run = { ...b.run, status: "running", startedAt: new Date().toISOString(), finishedAt: undefined, error: undefined, progress: "Finding identifiers" };
    claimed = true;
  });
  return claimed;
}

export type RunHooks = {
  /** Called before each billable call. Return false to stop (for example a daily cap). */
  allowCall?: () => Promise<boolean>;
};

export async function runBatch(id: string, hooks: RunHooks = {}): Promise<Batch | undefined> {
  const start = await getBatch(id);
  if (!start) return undefined;
  const demo = isDemoMode();
  const recorded = await demoResults(start.sample);
  const calls: ApiCall[] = [];
  let limited = false;
  const allow = async () => {
    if (demo) return false;
    if (!hooks.allowCall) return true;
    const ok = await hooks.allowCall();
    if (!ok) limited = true;
    return ok;
  };

  try {
    // 2. Text to JSON, one chunk at a time (a few in parallel). Cached chunks cost nothing.
    const chunks = chunkDocs(start.docs);
    const cache: Record<string, unknown> = { ...(start.cache ?? {}) };
    const todo = chunks.filter((c) => cache[c.key] === undefined);
    let done = chunks.length - todo.length;
    const progress = () => updateBatch(id, (b) => void (b.run.progress = `Finding identifiers: ${done} of ${chunks.length} document${chunks.length === 1 ? "" : "s"} read`));
    if (todo.length) await progress();

    const readOne = async (chunk: Chunk) => {
      const rec = recorded?.chunks[chunk.key] ?? recorded?.chunks[chunk.label];
      if (await allow()) {
        try {
          const r = await extractChunk(chunk);
          cache[chunk.key] = r.raw;
          calls.push(r.call);
        } catch (err) {
          if (err instanceof SullyError) calls.push(err.call);
          throw err;
        }
      } else if (rec !== undefined) {
        cache[chunk.key] = rec;
        calls.push(recordedCall(chunk.label, { text: chunk.text, schema: IDENTIFIER_SCHEMA }, { data: rec }, TEXT_TO_JSON_PATH, demo));
      } else if (limited) {
        throw limitError();
      } else {
        cache[chunk.key] = { identifiers: [] };
        const call = demoCall(chunk.label, { text: chunk.text, schema: IDENTIFIER_SCHEMA }, { data: { identifiers: [] } }, TEXT_TO_JSON_PATH);
        call.note = "Demo mode: no recorded run for this text, so only the plain-code patterns ran. Add your Sully keys to find names and places.";
        calls.push(call);
      }
      done++;
      await progress();
    };
    let failure: unknown;
    for (let i = 0; i < todo.length; i += PARALLEL_CHUNKS) {
      const results = await Promise.allSettled(todo.slice(i, i + PARALLEL_CHUNKS).map(readOne));
      failure = results.find((r) => r.status === "rejected")?.reason;
      if (failure) break;
    }
    await updateBatch(id, (b) => {
      b.cache = pruneCache(cache, chunks);
      b.calls.push(...calls.splice(0));
      if (!failure) b.run.progress = "Checking the output";
    });
    if (failure) throw failure;

    // 3 to 5. Plain code.
    const batch = (await getBatch(id))!;
    const first = assemble(batch, []);

    // 6. M1 leak review of the tagged output.
    const tagged = first.outputs.tags.map((o) => ({ doc: batch.docs.find((d) => d.id === o.doc)!, text: o.text, marks: o.marks }));
    let suggestions: Suggestion[] = [];
    let reviewNote: string | undefined;
    let reviewRaw: unknown;
    if (await allow()) {
      await updateBatch(id, (b) => void (b.run.progress = "M1 is reading the de-identified text"));
      try {
        const r = await callReview(tagged);
        calls.push(r.call);
        reviewRaw = r.raw;
        const read = readSuggestions(r.raw, tagged, first.spans);
        suggestions = read.suggestions;
        if (read.ignored) reviewNote = `${read.ignored} M1 item${read.ignored === 1 ? " was" : "s were"} not used: the words were not in the output, were already replaced, or were a year on its own.`;
      } catch (err) {
        if (err instanceof SullyError) calls.push(err.call);
        reviewNote = `The M1 leak review did not run (${toAppError(err).message}). The plain-code checks still ran. Run again to retry.`;
      }
    } else if (recorded?.review !== undefined) {
      suggestions = readSuggestions(recorded.review, tagged, first.spans).suggestions;
      calls.push(recordedCall("M1 leak review of the de-identified text", reviewRequest(tagged), recorded.review, undefined, demo));
    } else {
      reviewNote = limited ? "Today's live limit is used up, so the M1 leak review was skipped." : "Demo mode: the M1 leak review needs your Sully keys.";
      calls.push(demoCall("M1 leak review of the de-identified text", reviewRequest(tagged), { note: "Not sent in demo mode." }));
    }

    const result = assemble(batch, suggestions, reviewNote);
    return await updateBatch(id, (b) => {
      b.run = { status: "done", startedAt: b.run.startedAt, finishedAt: new Date().toISOString(), result };
      b.review = reviewRaw;
      b.approved = undefined;
      b.calls.push(...calls.splice(0));
    });
  } catch (err) {
    return await updateBatch(id, (b) => {
      b.run = { ...b.run, status: "error", finishedAt: new Date().toISOString(), progress: undefined, error: toAppError(err) };
      b.calls.push(...calls.splice(0));
      if (err instanceof SullyError && !b.calls.some((x) => x.id === err.call.id)) b.calls.push(err.call);
    });
  }
}

/** Text to JSON's entries for each document, from the cache. */
function foundByDoc(batch: Batch): Record<string, RawIdentifier[]> {
  const found: Record<string, RawIdentifier[]> = {};
  for (const c of chunkDocs(batch.docs)) (found[c.doc] ??= []).push(...readIdentifiers(batch.cache?.[c.key]));
  return found;
}

/** Steps 3 to 5, all plain code: spans, key, both outputs, checks. Also used after every reviewer change. */
export function assemble(batch: Batch, suggestions: Suggestion[], reviewNote?: string): Result {
  const patterns = Object.fromEntries(batch.docs.map((d) => [d.id, findPatterns(d.text)]));
  const { spans, dropped } = buildSpans({ docs: batch.docs, patterns, found: foundByDoc(batch), edits: batch.edits });
  const key = buildKey(batch.id, spans, batch.docs);
  const outputs = {} as Record<Mode, Output[]>;
  for (const mode of ["tags", "surrogates"] as Mode[]) {
    const ctx = renderContext(spans, key, mode, batch.docs, batch.id);
    outputs[mode] = batch.docs.map((d) => ({ doc: d.id, ...render(d, spans, ctx) }));
  }
  // A suggestion that is now covered by a span (the reviewer accepted it, or removed it by hand) is done.
  const live = suggestions.map((s) => {
    if (s.status !== "open" || s.start === undefined) return s;
    const covered = spans.some((x) => x.doc === s.doc && !x.kept && x.start <= s.start! && x.end >= s.end!);
    return covered ? { ...s, status: "accepted" as const } : s;
  });
  const checked = outputs[batch.mode].map((o) => ({ doc: batch.docs.find((d) => d.id === o.doc)!, text: o.text, marks: o.marks }));
  return { spans, outputs, dropped, suggestions: live, key, checks: runChecks(checked, spans, live), reviewNote };
}

/** After a reviewer change: plain code again, free. */
export function recompute(batch: Batch): Result | undefined {
  const prev = batch.run.result;
  if (!prev) return undefined;
  return assemble(batch, prev.suggestions, prev.reviewNote);
}

function pruneCache(cache: Record<string, unknown>, chunks: Chunk[]): Record<string, unknown> {
  return Object.fromEntries(chunks.filter((c) => cache[c.key] !== undefined).map((c) => [c.key, cache[c.key]]));
}

function recordedCall(label: string, body: unknown, response: unknown, path: string | undefined, demo: boolean): ApiCall {
  const call = demoCall(`${label}${demo ? "" : " (recorded)"}`, body, response, path);
  call.note = demo ? "Demo mode: this request was not sent. The response is a recorded live run." : "Today's live limit is used up, so this is a recorded live run. The request was not sent.";
  return call;
}

function limitError() {
  return new Error("Today's live limit for this demo is used up. Try a sample note, which replays a recorded run, or come back tomorrow.");
}
