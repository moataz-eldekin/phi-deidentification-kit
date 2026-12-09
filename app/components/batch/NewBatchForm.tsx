"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Field, Input, Textarea } from "@/components/ui/Field";
import { api, asAppError, postJson } from "@/lib/client";
import type { SampleNote } from "@/lib/samples";
import type { AppError, Mode } from "@/lib/types";

/** Start a batch: a sample note, pasted text, or text files. Nothing is sent to Sully until the reviewer runs it. */
export function NewBatchForm() {
  const router = useRouter();
  const [samples, setSamples] = useState<SampleNote[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [mode, setMode] = useState<Mode>("tags");

  useEffect(() => {
    api<{ samples: SampleNote[] }>("/api/samples").then((r) => setSamples(r.samples), (e) => setError(asAppError(e)));
  }, []);

  const go = async (make: () => Promise<{ id: string }>, label: string) => {
    setBusy(label);
    setError(null);
    try {
      const { id } = await make();
      router.push(`/batches/${id}?run=1`);
    } catch (e) {
      setError(asAppError(e));
      setBusy(null);
    }
  };

  const submitText = () => go(() => postJson("/api/batches", { text, title, mode }), "text");
  const submitFiles = () =>
    go(() => {
      const form = new FormData();
      files.forEach((f) => form.append("file", f));
      form.append("title", title);
      form.append("mode", mode);
      return api<{ id: string }>("/api/batches", { method: "POST", body: form });
    }, "files");

  return (
    <div className="flex flex-col gap-10">
      {error ? <ErrorNotice error={error} /> : null}

      <section className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-[24px] font-medium tracking-[-0.02em]">Start with a sample note</h2>
          <p className="text-graphite">Eight synthetic notes, each with traps: spoken phone numbers, names that are also words, eponyms like Parkinson disease that must stay.</p>
        </div>
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {samples.map((s) => (
            <li key={s.slug}>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => go(() => postJson("/api/batches", { sample: s.slug }), s.slug)}
                className="flex h-full w-full flex-col gap-1 rounded-[16px] border border-fog bg-paper p-5 text-left hover:border-silver disabled:opacity-60"
              >
                <span className="flex items-center gap-2 text-[16px] font-medium">
                  <FileText aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                  {s.title}
                  {busy === s.slug ? <span className="text-[14px] font-normal text-graphite">Opening…</span> : null}
                </span>
                <span className="text-[14px] text-graphite">{s.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-6 rounded-[16px] border border-fog bg-paper p-6 md:p-10">
        <div className="flex flex-col gap-1">
          <h2 className="text-[24px] font-medium tracking-[-0.02em]">Or bring your own text</h2>
          <p className="text-graphite">
            Paste one document, or upload several text files from the same patient: a name found in one is removed from all of them, and each person keeps one tag across the batch. Use synthetic text unless your organization has an agreement with Sully that covers patient data.
          </p>
        </div>
        <Field label="Batch name (optional, do not use a patient's name)" htmlFor="title">
          <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Cardiology letters, March" maxLength={120} />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[14px] font-medium">Output</legend>
          <label className="flex items-start gap-3">
            <input type="radio" name="mode" checked={mode === "tags"} onChange={() => setMode("tags")} className="mt-1" />
            <span>
              <span className="font-medium">Tags</span> <span className="text-graphite">[NAME_1], [DATE_2]: every identifier removed, Safe Harbor style.</span>
            </span>
          </label>
          <label className="flex items-start gap-3">
            <input type="radio" name="mode" checked={mode === "surrogates"} onChange={() => setMode("surrogates")} className="mt-1" />
            <span>
              <span className="font-medium">Realistic</span> <span className="text-graphite">made-up names and numbers, dates shifted by the same number of days. Shifted dates are not Safe Harbor.</span>
            </span>
          </label>
          <p className="text-[12px] text-graphite">You can switch after the run; both are worked out.</p>
        </fieldset>
        <Field label="Paste a document" htmlFor="text">
          <Textarea id="text" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a note, letter, report or transcript" />
        </Field>
        <div className="flex flex-wrap items-center gap-4">
          <Button onClick={submitText} disabled={Boolean(busy) || text.trim().length < 20}>
            {busy === "text" ? "Adding…" : "Add and de-identify"}
          </Button>
          <span className="text-graphite">or</span>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-fog px-5 py-[11px] hover:bg-cream">
            <Upload aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            Choose text files
            <input type="file" multiple accept=".txt,.md,.csv,.vtt,.srt,text/plain" className="sr-only" onChange={(e) => setFiles([...(e.target.files ?? [])])} />
          </label>
          {files.length ? (
            <Button variant="secondary" onClick={submitFiles} disabled={Boolean(busy)}>
              {busy === "files" ? "Adding…" : `Add ${files.length} file${files.length === 1 ? "" : "s"}`}
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
