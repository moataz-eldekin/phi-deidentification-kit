"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, CircleAlert, Download, KeyRound, LoaderCircle, Play, ShieldCheck, Trash2, X } from "lucide-react";
import { ApiCallsPanel } from "@/components/batch/ApiCallsPanel";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Select } from "@/components/ui/Field";
import { api, asAppError, postJson } from "@/lib/client";
import { batchStatus, STATUS_LABELS } from "@/lib/format";
import type { AppError, Batch, Category, Mode, Span, Suggestion } from "@/lib/types";

export const CATEGORY_LABELS: Record<Category, string> = {
  name: "Name",
  street_address: "Street address",
  city_or_place: "City or place",
  zip: "ZIP code",
  facility: "Facility",
  employer_or_school: "Employer or school",
  date: "Date",
  age_over_89: "Age over 89",
  phone: "Phone",
  fax: "Fax",
  email: "Email",
  ssn: "SSN",
  medical_record_number: "Medical record number",
  health_plan_id: "Health plan ID",
  account_number: "Account number",
  license_number: "License number",
  vehicle_id: "Vehicle ID",
  device_id: "Device ID",
  url: "Web address",
  ip_address: "IP address",
  other_unique_id: "Other unique ID",
};

const SOURCE_LABELS: Record<string, string> = {
  pattern: "plain-code pattern",
  sully: "Sully Text to JSON",
  expanded: "same name or number found elsewhere",
  reviewer: "added by the reviewer",
  m1: "M1 leak review, accepted",
};

/** Highlight colour by kind: people, places, dates, numbers. */
function tone(c: Category): string {
  if (c === "name") return "bg-sky/40";
  if (c === "date" || c === "age_over_89") return "bg-sage/70";
  if (["street_address", "city_or_place", "zip", "facility", "employer_or_school"].includes(c)) return "bg-[#efe3c8]";
  return "bg-fog";
}

export function BatchView({ initialBatch, readOnly }: { initialBatch: Batch; readOnly: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [batch, setBatch] = useState(initialBatch);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState(false);
  const [docId, setDocId] = useState(initialBatch.docs[0]?.id);
  const [selected, setSelected] = useState<string | null>(null);
  const [pick, setPick] = useState<{ doc: string; start: number; end: number; text: string } | null>(null);
  const [category, setCategory] = useState<Category>("name");
  const started = useRef(false);

  const result = batch.run.result;
  const running = batch.run.status === "running";
  const status = batchStatus(batch);
  const doc = batch.docs.find((d) => d.id === docId) ?? batch.docs[0];

  const run = useCallback(async () => {
    setError(null);
    try {
      const r = await postJson<{ batch: Batch }>(`/api/batches/${batch.id}/run`, {});
      setBatch(r.batch);
    } catch (e) {
      setError(asAppError(e));
    }
  }, [batch.id]);

  // Opened from the new-batch form: start the run once.
  useEffect(() => {
    if (params.get("run") === "1" && !started.current && !readOnly && batch.run.status === "idle") {
      started.current = true;
      router.replace(`/batches/${batch.id}`);
      void run();
    }
  }, [params, readOnly, batch.run.status, batch.id, router, run]);

  // Poll while running.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        const r = await api<{ batch: Batch }>(`/api/batches/${batch.id}`);
        setBatch(r.batch);
      } catch (e) {
        setError(asAppError(e));
      }
    }, 1200);
    return () => clearInterval(t);
  }, [running, batch.id]);

  const edit = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await postJson<{ batch: Batch }>(`/api/batches/${batch.id}/edit`, body);
      setBatch(r.batch);
      setPick(null);
    } catch (e) {
      setError(asAppError(e));
    } finally {
      setBusy(false);
    }
  };

  const approve = async (yes: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const r = await postJson<{ batch: Batch }>(`/api/batches/${batch.id}/approve`, { approve: yes });
      setBatch(r.batch);
    } catch (e) {
      setError(asAppError(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this batch? The original text, the output and the key are removed from this app's data folder.")) return;
    try {
      await api(`/api/batches/${batch.id}`, { method: "DELETE" });
      router.push("/");
      router.refresh();
    } catch (e) {
      setError(asAppError(e));
    }
  };

  const spans = useMemo(() => (result?.spans ?? []).filter((s) => s.doc === doc?.id), [result, doc]);
  const output = result?.outputs[batch.mode].find((o) => o.doc === doc?.id);
  const span = result?.spans.find((s) => s.id === selected);
  const removed = (result?.spans ?? []).filter((s) => !s.kept);
  const counts = useMemo(() => {
    const m = new Map<Category, number>();
    for (const s of removed) m.set(s.category, (m.get(s.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [removed]);
  const openSuggestions = (result?.suggestions ?? []).filter((s) => s.status === "open");
  const failing = (result?.checks ?? []).filter((c) => !c.pass);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-2">
          <h1 className="font-serif text-[40px] leading-[1.1] tracking-[-0.03em]">{batch.title}</h1>
          <div className="flex flex-wrap items-center gap-2 text-[14px] text-graphite">
            <Badge tone={status === "approved" ? "sky" : "outline"}>{STATUS_LABELS[status]}</Badge>
            <span>
              {batch.docs.length} document{batch.docs.length === 1 ? "" : "s"} · {batch.docs.reduce((n, d) => n + d.text.length, 0).toLocaleString()} characters
            </span>
            {batch.sourceName ? <span>· {batch.sourceName}</span> : null}
          </div>
        </div>
        {readOnly ? null : (
          <div className="flex flex-wrap gap-3">
            <Button onClick={run} disabled={running || busy}>
              {running ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" /> : <Play aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
              {running ? "Working" : result ? "Run again" : "De-identify"}
            </Button>
            <Button variant="secondary" onClick={remove} disabled={running}>
              <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.5} />
              Delete
            </Button>
          </div>
        )}
      </div>

      {error ? <ErrorNotice error={error} /> : null}
      {batch.run.status === "error" && batch.run.error ? <ErrorNotice error={batch.run.error} /> : null}
      {running ? (
        <div className="flex items-center gap-3 rounded-[16px] bg-cream p-5" role="status">
          <LoaderCircle aria-hidden className="h-5 w-5 animate-spin" />
          <span>{batch.run.progress ?? "Working"}</span>
        </div>
      ) : null}
      {result && batch.calls.some((c) => c.note?.includes("only the plain-code patterns ran")) ? (
        <p className="rounded-[16px] border border-ink bg-paper p-5">Demo mode: only the plain-code patterns ran on this text, so names, places and facilities were not looked for. Add your Sully keys to find them.</p>
      ) : null}
      {!result && !running && batch.run.status !== "error" ? (
        <p className="rounded-[16px] bg-cream p-5 text-graphite">Not run yet. De-identify finds the identifiers, writes the output and checks it. Nothing is sent to Sully before you click it.</p>
      ) : null}

      {result ? (
        <>
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-[1.3fr_1fr]">
            <div className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[18px] font-medium">
                  {removed.length} identifier{removed.length === 1 ? "" : "s"} removed
                </h2>
                <ModeSwitch mode={batch.mode} disabled={readOnly || busy} onChange={(m) => edit({ action: "mode", mode: m })} />
              </div>
              <div className="flex flex-wrap gap-2">
                {counts.map(([c, n]) => (
                  <span key={c} className={`rounded-[30px] px-3 py-1 text-[12px] font-medium ${tone(c)}`}>
                    {CATEGORY_LABELS[c]} {n}
                  </span>
                ))}
              </div>
              {batch.mode === "surrogates" ? (
                <p className="text-[14px] text-graphite">
                  Realistic output: made-up names and numbers, and every date moved {Math.abs(result.key.dateShiftDays)} days earlier, so the time between events stays true. Shifted dates are not Safe Harbor; use them under an expert determination, or switch to tags.
                </p>
              ) : (
                <p className="text-[14px] text-graphite">Tags: each person, date and number has one tag across the batch. Ages of 90 and over read 90+, and ZIP codes keep their first three digits.</p>
              )}
            </div>
            <Checks batch={batch} />
          </section>

          {result.suggestions.length || result.reviewNote ? (
            <Suggestions suggestions={result.suggestions} note={result.reviewNote} readOnly={readOnly} busy={busy} onAnswer={(s, accept) => edit({ action: accept ? "accept" : "reject", suggestion: s.id })} docs={batch.docs} />
          ) : null}

          {batch.docs.length > 1 ? (
            <div role="tablist" aria-label="Documents" className="flex flex-wrap gap-2">
              {batch.docs.map((d, i) => (
                <button
                  key={d.id}
                  role="tab"
                  aria-selected={d.id === doc?.id}
                  onClick={() => {
                    setDocId(d.id);
                    setSelected(null);
                    setPick(null);
                  }}
                  className={`rounded-full border px-4 py-2 text-[14px] ${d.id === doc?.id ? "border-ink bg-ink text-paper" : "border-fog bg-paper hover:bg-cream"}`}
                >
                  {i + 1}. {d.name}
                </button>
              ))}
            </div>
          ) : null}

          {doc && output ? (
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Pane title="Original" hint={readOnly ? "Highlighted text is removed." : "Click a highlight to keep it as written. Select text the app missed to remove it."}>
                <Original
                  text={doc.text}
                  spans={spans}
                  selected={selected}
                  onSelect={(id) => {
                    setSelected(id);
                    setPick(null);
                  }}
                  onPick={readOnly ? undefined : (start, end) => {
                    setSelected(null);
                    setPick({ doc: doc.id, start, end, text: doc.text.slice(start, end) });
                  }}
                />
              </Pane>
              <Pane title={batch.mode === "tags" ? "De-identified (tags)" : "De-identified (realistic)"} hint="What leaves when you approve it.">
                <Rendered text={output.text} marks={output.marks} selected={selected} onSelect={setSelected} spans={spans} />
              </Pane>
            </section>
          ) : null}

          {span ? (
            <SpanPanel
              span={span}
              tag={result.key.replacements[span.entity]?.tag}
              readOnly={readOnly}
              busy={busy}
              onKeep={(reason) => edit({ action: "keep", span: span.id, reason })}
              onUnkeep={() => edit({ action: "unkeep", span: span.id })}
              onUndoAdd={() => edit({ action: "remove-add", doc: span.doc, start: span.start, end: span.end })}
              onClose={() => setSelected(null)}
            />
          ) : null}
          {pick ? (
            <div className="flex flex-col gap-3 rounded-[16px] border border-ink bg-paper p-5 md:flex-row md:items-center">
              <span className="flex-1">
                Remove <span className="rounded-[4px] bg-cream px-1.5 py-0.5 font-mono text-[14px]">{pick.text.length > 80 ? `${pick.text.slice(0, 80)}…` : pick.text}</span> as
              </span>
              <Select aria-label="Kind of identifier" value={category} onChange={(e) => setCategory(e.target.value as Category)} className="md:w-64">
                {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </Select>
              <Button size="sm" onClick={() => edit({ action: "add", doc: pick.doc, start: pick.start, end: pick.end, category })} disabled={busy}>
                Remove it
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setPick(null)}>
                Cancel
              </Button>
            </div>
          ) : null}

          <Approval batch={batch} readOnly={readOnly} busy={busy} failing={failing.length} open={openSuggestions.length} onApprove={approve} />

          {result.dropped.length ? (
            <details className="rounded-[16px] border border-fog bg-paper p-6">
              <summary className="cursor-pointer text-[16px] font-medium">Not used ({result.dropped.length}): what Text to JSON returned that plain code set aside</summary>
              <ul className="mt-4 flex flex-col gap-2 text-[14px]">
                {result.dropped.map((d, i) => (
                  <li key={i} className="flex flex-wrap gap-2">
                    <span className="rounded-[4px] bg-cream px-1.5 font-mono">{d.text}</span>
                    <span className="text-graphite">
                      {CATEGORY_LABELS[d.category as Category] ?? d.category}: {d.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}

      <ApiCallsPanel calls={batch.calls} />
    </div>
  );
}

function ModeSwitch({ mode, disabled, onChange }: { mode: Mode; disabled: boolean; onChange: (m: Mode) => void }) {
  return (
    <div role="radiogroup" aria-label="Output" className="flex rounded-full border border-fog p-1">
      {(["tags", "surrogates"] as Mode[]).map((m) => (
        <button
          key={m}
          role="radio"
          aria-checked={mode === m}
          disabled={disabled}
          onClick={() => mode !== m && onChange(m)}
          className={`rounded-full px-4 py-1.5 text-[14px] ${mode === m ? "bg-ink text-paper" : "hover:bg-cream"}`}
        >
          {m === "tags" ? "Tags" : "Realistic"}
        </button>
      ))}
    </div>
  );
}

function Checks({ batch }: { batch: Batch }) {
  const checks = batch.run.result?.checks ?? [];
  const passed = checks.filter((c) => c.pass).length;
  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-fog bg-paper p-6">
      <h2 className="text-[18px] font-medium">
        Leak checks: {passed} of {checks.length} pass
      </h2>
      <ul className="flex flex-col gap-2">
        {checks.map((c) => (
          <li key={c.id} className="flex gap-2 text-[14px]">
            {c.pass ? <Check aria-label="Pass" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} /> : <CircleAlert aria-label="Check" className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />}
            <span>
              <span className={c.pass ? "" : "font-medium"}>{c.label}.</span> <span className="text-graphite">{c.detail}</span>
              {!c.pass && c.items?.length ? (
                <span className="mt-1 flex flex-wrap gap-1">
                  {c.items.slice(0, 12).map((it, i) => (
                    <span key={i} className="rounded-[4px] bg-cream px-1.5 font-mono text-[13px]">
                      {it.text}
                    </span>
                  ))}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Suggestions({ suggestions, note, readOnly, busy, onAnswer, docs }: { suggestions: Suggestion[]; note?: string; readOnly: boolean; busy: boolean; onAnswer: (s: Suggestion, accept: boolean) => void; docs: Batch["docs"] }) {
  return (
    <section className="flex flex-col gap-3 rounded-[16px] bg-cream p-6">
      <h2 className="text-[18px] font-medium">M1 leak review</h2>
      <p className="text-[14px] text-graphite">M1 read only the de-identified text and lists what it thinks could still point to someone. Nothing changes until you accept it.</p>
      {note ? <p className="text-[14px] text-graphite">{note}</p> : null}
      <ul className="flex flex-col gap-2">
        {suggestions.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 rounded-[16px] bg-paper p-4 md:flex-row md:items-center">
            <div className="flex flex-1 flex-col gap-1">
              <span>
                <span className="rounded-[4px] bg-cream px-1.5 font-mono text-[14px]">{s.quote}</span>
                <span className="ml-2 text-[12px] text-graphite">
                  {CATEGORY_LABELS[s.category]}
                  {docs.length > 1 ? ` · document ${docs.findIndex((d) => d.id === s.doc) + 1}` : ""}
                </span>
              </span>
              {s.reason ? <span className="text-[14px] text-graphite">{s.reason}</span> : null}
            </div>
            {s.status === "open" ? (
              readOnly ? (
                <Badge tone="outline">Open</Badge>
              ) : (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => onAnswer(s, true)} disabled={busy}>
                    Remove it
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => onAnswer(s, false)} disabled={busy}>
                    Keep it
                  </Button>
                </div>
              )
            ) : (
              <Badge tone="outline">{s.status === "accepted" ? "Removed" : "Kept as written"}</Badge>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Pane({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col rounded-[16px] border border-fog bg-paper">
      <div className="flex flex-col gap-0.5 border-b border-fog px-6 py-4">
        <h2 className="text-[16px] font-medium">{title}</h2>
        <p className="text-[12px] text-graphite">{hint}</p>
      </div>
      <div className="max-h-[640px] overflow-auto px-6 py-5">{children}</div>
    </div>
  );
}

/** The original text with each span highlighted. Text segments carry their offset, so a selection maps back to the text. */
function Original({ text, spans, selected, onSelect, onPick }: { text: string; spans: Span[]; selected: string | null; onSelect: (id: string) => void; onPick?: (start: number, end: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const parts: { start: number; end: number; span?: Span }[] = [];
  let pos = 0;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    if (s.start < pos) continue;
    if (s.start > pos) parts.push({ start: pos, end: s.start });
    parts.push({ start: s.start, end: s.end, span: s });
    pos = s.end;
  }
  if (pos < text.length) parts.push({ start: pos, end: text.length });

  const onMouseUp = () => {
    if (!onPick) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !ref.current) return;
    const r = sel.getRangeAt(0);
    const at = (node: Node, offset: number) => {
      const el = (node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element))?.closest<HTMLElement>("[data-s]");
      return el && ref.current!.contains(el) ? Number(el.dataset.s) + (node.nodeType === Node.TEXT_NODE ? offset : 0) : null;
    };
    let start = at(r.startContainer, r.startOffset);
    let end = at(r.endContainer, r.endOffset);
    if (start === null || end === null || end <= start) return;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end > start) onPick(start, end);
  };

  return (
    <div ref={ref} onMouseUp={onMouseUp} className="font-mono text-[13px] leading-[1.7] whitespace-pre-wrap">
      {parts.map((p) =>
        p.span ? (
          <button
            key={p.start}
            type="button"
            data-s={p.start}
            onClick={() => onSelect(p.span!.id)}
            title={`${CATEGORY_LABELS[p.span.category]}${p.span.kept ? " (kept as written)" : ""}`}
            className={`rounded-[3px] px-0.5 text-left ${p.span.kept ? "underline decoration-dotted underline-offset-4" : tone(p.span.category)} ${selected === p.span.id ? "outline-2 outline-ink" : ""} ${p.span.sources.includes("reviewer") || p.span.sources.includes("m1") ? "ring-1 ring-ink" : ""}`}
          >
            {text.slice(p.start, p.end)}
          </button>
        ) : (
          <span key={p.start} data-s={p.start}>
            {text.slice(p.start, p.end)}
          </span>
        ),
      )}
    </div>
  );
}

function Rendered({ text, marks, selected, onSelect, spans }: { text: string; marks: { start: number; end: number; span: string }[]; selected: string | null; onSelect: (id: string) => void; spans: Span[] }) {
  const parts: { start: number; end: number; span?: string }[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.start > pos) parts.push({ start: pos, end: m.start });
    parts.push(m);
    pos = m.end;
  }
  if (pos < text.length) parts.push({ start: pos, end: text.length });
  const byId = new Map(spans.map((s) => [s.id, s]));
  return (
    <div className="font-mono text-[13px] leading-[1.7] whitespace-pre-wrap">
      {parts.map((p) => {
        const s = p.span ? byId.get(p.span) : undefined;
        return s ? (
          <button key={p.start} type="button" onClick={() => onSelect(s.id)} className={`rounded-[3px] px-0.5 ${tone(s.category)} ${selected === s.id ? "outline-2 outline-ink" : ""}`}>
            {text.slice(p.start, p.end)}
          </button>
        ) : (
          <span key={p.start}>{text.slice(p.start, p.end)}</span>
        );
      })}
    </div>
  );
}

function SpanPanel({ span, tag, readOnly, busy, onKeep, onUnkeep, onUndoAdd, onClose }: { span: Span; tag?: string; readOnly: boolean; busy: boolean; onKeep: (reason: string) => void; onUnkeep: () => void; onUndoAdd: () => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const added = span.sources.length === 1 && (span.sources[0] === "reviewer" || span.sources[0] === "m1");
  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-ink bg-paper p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span>
            <span className={`rounded-[4px] px-1.5 font-mono text-[14px] ${tone(span.category)}`}>{span.text}</span>
            {tag && !span.kept ? <span className="ml-2 font-mono text-[14px] text-graphite">→ {tag}</span> : null}
          </span>
          <span className="text-[14px] text-graphite">
            {CATEGORY_LABELS[span.category]}
            {span.person ? ` (${span.person.replaceAll("_", " ")})` : ""} · found by {span.sources.map((s) => SOURCE_LABELS[s]).join(", ")}
          </span>
          {span.kept ? (
            <span className="text-[14px]">
              Kept as written by {span.kept.by}
              {span.kept.reason ? `: ${span.kept.reason}` : ""}
            </span>
          ) : null}
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1 hover:bg-cream">
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
      {readOnly ? null : span.kept ? (
        <div>
          <Button size="sm" onClick={onUnkeep} disabled={busy}>
            Remove it again
          </Button>
        </div>
      ) : added ? (
        <div>
          <Button size="sm" variant="secondary" onClick={onUndoAdd} disabled={busy}>
            Undo: keep it as written
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is not an identifier (optional)" className="flex-1 rounded-[4px] border border-fog px-3 py-2 text-[14px]" />
          <Button size="sm" variant="secondary" onClick={() => onKeep(reason)} disabled={busy}>
            Keep as written
          </Button>
        </div>
      )}
    </div>
  );
}

function Approval({ batch, readOnly, busy, failing, open, onApprove }: { batch: Batch; readOnly: boolean; busy: boolean; failing: number; open: number; onApprove: (yes: boolean) => void }) {
  const base = `/api/batches/${batch.id}/export`;
  return (
    <section className="flex flex-col gap-4 rounded-[16px] border border-fog bg-paper p-6 md:p-8">
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="h-5 w-5" strokeWidth={1.5} />
        <h2 className="text-[18px] font-medium">Release</h2>
      </div>
      {batch.approved ? (
        <p>
          Approved for release by {batch.approved.by} on <time suppressHydrationWarning>{new Date(batch.approved.at).toLocaleString()}</time>, {batch.approved.mode === "tags" ? "with tags" : "realistic"}.
        </p>
      ) : (
        <p className="text-graphite">{failing ? `${failing} check${failing === 1 ? "" : "s"} still open${open ? `, including ${open} M1 suggestion${open === 1 ? "" : "s"}` : ""}. Approve once every check passes.` : "Every check passes. Read the output once more, then approve it."}</p>
      )}
      <div className="flex flex-wrap gap-3">
        {readOnly ? null : batch.approved ? (
          <Button variant="secondary" onClick={() => onApprove(false)} disabled={busy}>
            Take back the approval
          </Button>
        ) : (
          <Button onClick={() => onApprove(true)} disabled={busy || failing > 0}>
            <ShieldCheck aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            Approve for release
          </Button>
        )}
        {batch.approved ? (
          <a href={`${base}?what=text`} className="inline-flex items-center gap-2 rounded-full border border-fog px-5 py-[11px] hover:bg-cream">
            <Download aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            De-identified text
          </a>
        ) : null}
        <a href={`${base}?what=report`} className="inline-flex items-center gap-2 rounded-full border border-fog px-5 py-[11px] hover:bg-cream">
          <Download aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          Report (no patient data)
        </a>
        <a href={`${base}?what=key`} className="inline-flex items-center gap-2 rounded-full border border-fog px-5 py-[11px] hover:bg-cream" onClick={(e) => !window.confirm("The key re-identifies the data. Store it apart from the output. Download it?") && e.preventDefault()}>
          <KeyRound aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          Key (contains PHI)
        </a>
      </div>
    </section>
  );
}
