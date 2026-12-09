/**
 * Step 5 of the pipeline (plain code, free): leak checks on the de-identified text.
 *
 *   patterns  run the identifier patterns again on the output (outside the replacements)
 *   names     every part of every removed name is searched for in the output
 *   numbers   every removed phone, ID or account number is searched for, digits only
 *   dates     every removed date is searched for as written
 *   ages      no age of 90 or more is left
 *   keep      the clinical eponyms in the input ("Parkinson disease", "Bell palsy") are still there
 *   review    the M1 leak review's suggestions are all accepted or rejected
 *
 * A check that fails lists exactly what it found, so the reviewer can remove it with one click.
 */
import { findPatterns, oldYearHits } from "./patterns";
import { getRules } from "./rules";
import { findAll, nameTokens } from "./spans";
import type { CheckResult, Doc, Span, Suggestion } from "./types";

type Output = { doc: Doc; text: string; marks: { start: number; end: number }[] };

const outside = (o: Output, start: number, end: number) => !o.marks.some((m) => start < m.end && end > m.start);

export function runChecks(outputs: Output[], spans: Span[], suggestions: Suggestion[]): CheckResult[] {
  const active = spans.filter((s) => !s.kept);
  const kept = spans.filter((s) => s.kept);
  const keptText = (doc: string, start: number, end: number) => kept.some((k) => k.doc === doc && k.start <= start && k.end >= end);
  const checks: CheckResult[] = [];

  // Patterns on the output.
  const patternHits: { doc: string; text: string }[] = [];
  for (const o of outputs) {
    for (const h of findPatterns(o.text)) {
      if (!outside(o, h.start, h.end)) continue;
      // Text the reviewer kept on purpose is not a leak.
      if (kept.some((k) => k.doc === o.doc.id && k.text.includes(h.text))) continue;
      patternHits.push({ doc: o.doc.id, text: h.text });
    }
  }
  checks.push({
    id: "patterns",
    label: "No phone, date, email, ID or ZIP pattern left",
    pass: patternHits.length === 0,
    detail: patternHits.length ? `${patternHits.length} left in the output.` : "The identifier patterns find nothing in the output.",
    items: patternHits,
  });

  // Name parts.
  const parts = new Set<string>();
  for (const s of active) if (s.category === "name") for (const t of nameTokens(s.text)) if (t.length >= 3) parts.add(t);
  const nameHits: { doc: string; text: string }[] = [];
  for (const o of outputs) {
    const plain = o.text.normalize("NFKD").replace(/[̀-ͯ]/g, "");
    for (const p of parts) {
      for (const h of findAll(plain, p, false)) {
        if (!outside(o, h.start, h.end)) continue;
        if (isClinical(plain, h.end, p)) continue;
        const word = o.text.slice(h.start, h.end);
        // Lowercase common words ("will", "hope") are not the name.
        if (word === word.toLowerCase()) continue;
        if (kept.some((k) => k.doc === o.doc.id && k.text.toLowerCase().includes(p))) continue;
        nameHits.push({ doc: o.doc.id, text: word });
      }
    }
  }
  checks.push({
    id: "names",
    label: "No part of a removed name is left",
    pass: nameHits.length === 0,
    detail: nameHits.length ? `${nameHits.length} name part${nameHits.length === 1 ? "" : "s"} still in the output.` : `None of the ${parts.size} name parts found appears in the output.`,
    items: dedupe(nameHits),
  });

  // Numbers, digits only.
  const numberCats = new Set(["phone", "fax", "ssn", "medical_record_number", "health_plan_id", "account_number", "license_number", "vehicle_id", "device_id", "ip_address", "other_unique_id", "zip"]);
  const numbers = new Set<string>();
  for (const s of active) {
    if (!numberCats.has(s.category)) continue;
    const d = s.text.replace(/\D/g, "");
    if (d.length >= 5) numbers.add(s.category === "zip" ? d.slice(0, 5) : d);
  }
  const numberHits: { doc: string; text: string }[] = [];
  for (const o of outputs) {
    const runs = [...o.text.matchAll(/[\d][\d\s().-]*\d/g)];
    for (const r of runs) {
      const d = r[0].replace(/\D/g, "");
      if (!outside(o, r.index!, r.index! + r[0].length)) continue;
      for (const n of numbers) if (d.includes(n)) numberHits.push({ doc: o.doc.id, text: r[0] });
    }
  }
  checks.push({
    id: "numbers",
    label: "No removed number is left",
    pass: numberHits.length === 0,
    detail: numberHits.length ? `${numberHits.length} found again.` : `None of the ${numbers.size} removed numbers appears in the output.`,
    items: dedupe(numberHits),
  });

  // Dates as written.
  const dateHits: { doc: string; text: string }[] = [];
  const dates = new Set(active.filter((s) => s.category === "date" && s.text.length >= 4).map((s) => s.text));
  for (const o of outputs) {
    for (const t of dates) for (const h of findAll(o.text, t)) if (outside(o, h.start, h.end) && !keptText(o.doc.id, h.start, h.end)) dateHits.push({ doc: o.doc.id, text: t });
  }
  checks.push({
    id: "dates",
    label: "No removed date is left",
    pass: dateHits.length === 0,
    detail: dateHits.length ? `${dateHits.length} found again.` : `None of the ${dates.size} removed dates appears in the output.`,
    items: dedupe(dateHits),
  });

  // Ages of 90 and over.
  const over89 = spans.some((s) => s.category === "age_over_89");
  const ageHits = outputs.flatMap((o) =>
    [...findPatterns(o.text).filter((h) => h.category === "age_over_89"), ...(over89 ? oldYearHits(o.text) : [])]
      .filter((h) => outside(o, h.start, h.end) && !keptText(o.doc.id, h.start, h.end))
      .map((h) => ({ doc: o.doc.id, text: h.text })),
  );
  checks.push({
    id: "ages",
    label: "No age over 89",
    pass: ageHits.length === 0,
    detail: ageHits.length ? `${ageHits.length} left.` : over89 ? "Ages of 90 and over are written as 90+, and no year that could show that age is left." : "Ages of 90 and over are written as 90+.",
    items: ageHits,
  });

  // Clinical eponyms survive.
  const lost: { doc: string; text: string }[] = [];
  let eponymCount = 0;
  const { eponyms } = getRules();
  for (const o of outputs) {
    for (const e of eponyms) {
      const before = findAll(o.doc.text, e).filter((h) => isClinical(o.doc.text, h.end, e)).length;
      if (!before) continue;
      eponymCount += before;
      const after = findAll(o.text, e).filter((h) => isClinical(o.text, h.end, e)).length;
      if (after < before) lost.push({ doc: o.doc.id, text: e });
    }
  }
  checks.push({
    id: "keep",
    label: "Clinical terms named after people are kept",
    pass: lost.length === 0,
    detail: lost.length ? `${lost.length} removed by mistake. Keep them with one click.` : eponymCount ? `All ${eponymCount} kept (for example ${firstEponym(outputs)}).` : "None in these documents.",
    items: lost,
  });

  const open = suggestions.filter((s) => s.status === "open");
  checks.push({
    id: "review",
    label: "M1 leak review answered",
    pass: open.length === 0,
    detail: open.length ? `${open.length} suggestion${open.length === 1 ? "" : "s"} to accept or reject.` : suggestions.length ? `All ${suggestions.length} answered.` : "M1 found nothing else that could identify someone.",
    items: open.map((s) => ({ doc: s.doc, text: s.quote })),
  });

  return checks;
}

function isClinical(text: string, end: number, word: string): boolean {
  const { clinicalNouns, eponyms } = getRules();
  if (!eponyms.some((e) => e.toLowerCase() === word.toLowerCase())) return false;
  const after = text.slice(end, end + 40).toLowerCase();
  return new RegExp(`^(?:['’]s)?[\\s-]+(?:\\p{L}+[\\s-]+)?(?:${clinicalNouns.join("|")})\\b`, "u").test(after) || /^\s*\d/.test(after);
}

function firstEponym(outputs: Output[]): string {
  const { eponyms } = getRules();
  for (const o of outputs) for (const e of eponyms) if (findAll(o.text, e).some((h) => isClinical(o.text, h.end, e))) return e;
  return "";
}

function dedupe(items: { doc: string; text: string }[]) {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(`${i.doc}|${i.text}`) ? false : (seen.add(`${i.doc}|${i.text}`), true)));
}
