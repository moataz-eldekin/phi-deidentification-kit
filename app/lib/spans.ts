/**
 * Step 3 of the pipeline (plain code): turn pattern hits and Text to JSON's list into exact
 * stretches of text to replace.
 *
 *   - every string Text to JSON returned is looked up in the text; one that is not there word
 *     for word is dropped and shown to the reviewer, never guessed at
 *   - every place it appears is covered, in every document of the batch, so a name found in the
 *     letterhead of one note is also removed from the others
 *   - each part of a person's name is searched on its own too ("Okafor", "Margaret")
 *   - guards keep clinical words: eponyms before a clinical noun ("Bell palsy", "Parkinson
 *     disease"), a year on its own, and clinical number pairs ("5/5", "2/6 murmur")
 *   - overlapping finds are merged; the reviewer's changes are applied last
 *   - spans of the same person, date or number share an entity, so they get the same replacement
 */
import { isClinicalPair, isYearOnly, oldYearHits, type Hit } from "./patterns";
import { getRules } from "./rules";
import { parseDate } from "./dates";
import type { RawIdentifier } from "./extract";
import type { Category, Doc, Dropped, Edits, Person, Source, Span } from "./types";

type Candidate = { doc: string; start: number; end: number; text: string; category: Category; person?: Person; source: Source };

const LETTER = /[\p{L}\p{N}]/u;
const NAME_TOKEN = /[\p{L}][\p{L}'’.-]*/gu;

/** Capitalized words that come before a name but are not a first name. */
export const NOT_FIRST_NAME = new Set(["dear", "hi", "hello", "patient", "client", "called", "seen", "per", "from", "to", "with", "and", "cc", "attn", "sincerely", "signed", "by", "referring", "attending", "the"]);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every place `needle` appears in `text` as a whole word (not inside a longer word). */
export function findAll(text: string, needle: string, caseSensitive = true): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  if (!needle) return out;
  const re = new RegExp(esc(needle).replace(/\s+/g, "\\s+"), caseSensitive ? "gu" : "giu");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index;
    const end = start + m[0].length;
    const before = text[start - 1] ?? "";
    const after = text[end] ?? "";
    const wordStart = !LETTER.test(needle[0]) || !LETTER.test(before);
    const wordEnd = !LETTER.test(needle[needle.length - 1]) || !LETTER.test(after);
    if (wordStart && wordEnd) out.push({ start, end });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

/** Removes a leading title ("Dr. ", "Mrs ") and a trailing credential (", MD"). */
function cleanName(s: string): string {
  const { titles } = getRules();
  let t = s.trim();
  t = t.replace(new RegExp(`^(?:${titles.map(esc).join("|")})\\.?\\s+`, "i"), "");
  t = t.replace(/,?\s+(?:MD|DO|NP|PA-?C?|RN|LCSW|PhD|FACC|DDS)\.?$/i, "");
  return t.trim();
}

/** True when the word at [start, end) is part of a clinical term: "Bell palsy", "Parkinson's disease", "enfermedad de Crohn". */
function clinicalContext(text: string, start: number, end: number): boolean {
  const { clinicalNouns, clinicalPrefixes } = getRules();
  const after = text.slice(end, end + 40).toLowerCase();
  const nouns = clinicalNouns.map(esc).join("|");
  if (new RegExp(`^(?:['’]s)?[\\s-]+(?:\\p{L}+[\\s-]+)?(?:${nouns})\\b`, "u").test(after)) return true;
  const before = text.slice(Math.max(0, start - 30), start).toLowerCase();
  return clinicalPrefixes.some((p) => before.trimEnd().endsWith(p));
}

/** A word that is a known eponym used without a person around it ("Apgar 8 and 9", "Foley removed", "Glasgow score"). */
function isEponymUse(text: string, start: number, end: number, word: string): boolean {
  if (clinicalContext(text, start, end)) return true;
  const { eponyms } = getRules();
  if (!eponyms.some((e) => e.toLowerCase() === word.toLowerCase())) return false;
  // "Apgar 8", "Glasgow 14", "Wells 1": an eponym followed by a number is a score.
  return /^\s*\d/.test(text.slice(end, end + 6));
}

const SHORT_DATE_CONTEXT = /^\s*(?:murmur|strength|pain|vision|tab|tablets?|scale|score|mmhg|bp|x\b)/i;

/** Why a Text to JSON entry is not used, or null if it is fine. */
function rejectReason(item: RawIdentifier, over89 = false): string | null {
  const t = item.text.trim();
  if (t.length < 2) return "Too short to be an identifier";
  // A year on its own may stay, unless the batch has an age of 90 or more and the year could show it.
  if (item.category === "date" && isYearOnly(t) && !(over89 && oldYearHits(t.replace(/^in\s+/i, "")).length)) return "A year on its own may stay under Safe Harbor";
  if (item.category === "date" && isClinicalPair(t)) return "A clinical number, not a date";
  if (item.category === "name" && !/\p{L}{2}/u.test(cleanName(t))) return "Only a title or initial";
  const { states, payers } = getRules();
  if (item.category !== "name" && /^\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AaPp]\.?[Mm]\.?)?$/.test(t)) return "A time of day on its own is not a date";
  if (item.category !== "name" && states.some((s) => s.toLowerCase() === t.replace(/[.,]$/, "").toLowerCase())) return "A US state may stay under Safe Harbor";
  if (["facility", "employer_or_school", "health_plan_id", "other_unique_id"].includes(item.category) && /\D/.test(t) && payers.some((p) => new RegExp(`\\b${esc(p)}\\b`, "i").test(t)) && !/\d{3}/.test(t)) return "An insurance plan name is not an identifier (the member ID is)";
  return null;
}

export type BuildInput = {
  docs: Doc[];
  patterns: Record<string, Hit[]>;
  /** Text to JSON's entries for each document (all chunks of it together). */
  found: Record<string, RawIdentifier[]>;
  edits: Edits;
};

export function buildSpans({ docs, patterns, found, edits }: BuildInput): { spans: Span[]; dropped: Dropped[] } {
  const dropped: Dropped[] = [];
  const cands: Candidate[] = [];
  const byId = new Map(docs.map((d) => [d.id, d]));

  // An age of 90 or more anywhere in the batch: years that could show it are removed too.
  const over89 = docs.some((d) => (patterns[d.id] ?? []).some((h) => h.category === "age_over_89") || (found[d.id] ?? []).some((i) => i.category === "age_over_89"));

  // 1. Pattern hits.
  if (over89) for (const d of docs) for (const h of oldYearHits(d.text)) cands.push({ doc: d.id, ...h, source: "pattern" });
  const eponyms = getRules().eponyms.map((e) => e.toLowerCase());
  for (const d of docs)
    for (const h of patterns[d.id] ?? []) {
      // "Parkinson Disease Clinic" is a service, not a named facility.
      if (h.category === "facility" && h.text.split(/\s+/).some((w) => eponyms.includes(w.toLowerCase().replace(/['’]s$/, "")))) continue;
      cands.push({ doc: d.id, ...h, source: "pattern" });
    }

  // 2. Text to JSON's entries, located in every document of the batch.
  const seen = new Set<string>();
  const items: { doc: string; item: RawIdentifier; text: string }[] = [];
  for (const d of docs) {
    for (const item of found[d.id] ?? []) {
      const reason = rejectReason(item, over89);
      if (reason) {
        dropped.push({ doc: d.id, text: item.text, category: item.category, reason });
        continue;
      }
      const text = item.category === "name" ? cleanName(item.text) : item.text.trim();
      const key = `${item.category}|${text}`;
      const inOwn = findAll(d.text, text).length || findAll(d.text, text, false).length;
      if (!inOwn) {
        dropped.push({ doc: d.id, text: item.text, category: item.category, reason: "Not in the text word for word, so it was not used" });
        continue;
      }
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ doc: d.id, item, text });
    }
  }
  // 2b. Text to JSON sometimes gives only the surname ("Steinberg") where the text has the full name
  // ("Dr. Rachel Steinberg", "Michael Torres, MD"). Add the full name, so the first name goes too.
  const ttl = getRules().titles.map((x) => esc(x.replace(/\.$/, ""))).join("|");
  const cred = "MD|DO|NP|PA-C|PA|RN|LCSW|LPC|PhD|PsyD|DNP|FACC|FACP|MPH|DPM|OD|DDS";
  const word = "(?:\\p{Lu}[\\p{Ll}'’-]+|\\p{Lu}\\.)";
  for (const it of [...items]) {
    if (it.item.category !== "name" || /\s/.test(it.text)) continue;
    const s = esc(it.text);
    const res = [
      new RegExp(`\\b(?:${ttl})\\.?[ \\t]+((?:${word}[ \\t]+){1,3})${s}(?![\\p{L}])`, "gu"),
      new RegExp(`(?<![\\p{L}])((?:${word}[ \\t]+){1,3})${s},?[ \\t]+(?:${cred})\\b`, "gu"),
    ];
    for (const d of docs)
      for (const re of res)
        for (const m of d.text.matchAll(re)) {
          const first = m[1].trim().split(/[ \t]+/).filter((w) => !NOT_FIRST_NAME.has(w.toLowerCase()) && !new RegExp(`^(?:${ttl})\\.?$`).test(w));
          if (!first.length) continue;
          const full = `${first.join(" ")} ${it.text}`;
          const key = `name|${full}`;
          if (seen.has(key) || !findAll(d.text, full).length) continue;
          seen.add(key);
          items.push({ doc: d.id, item: { ...it.item, text: full }, text: full });
        }
  }

  for (const { doc, item, text } of items) {
    for (const d of docs) {
      let hits = findAll(d.text, text);
      if (!hits.length && item.category !== "name") hits = findAll(d.text, text, false);
      for (const h of hits) {
        if (item.category === "date" && SHORT_DATE_CONTEXT.test(d.text.slice(h.end, h.end + 12)) && isClinicalPair(text)) continue;
        if (item.category === "name" && isEponymUse(d.text, h.start, h.end, text)) continue;
        cands.push({ doc: d.id, ...h, text: d.text.slice(h.start, h.end), category: item.category, person: item.person ?? undefined, source: d.id === doc ? "sully" : "expanded" });
      }
    }
  }

  // 3. Each part of a name on its own ("Okafor", "Margaret", "Hayes" from "Whitaker-Hayes").
  const { titles } = getRules();
  const titleSet = new Set(titles.map((t) => t.toLowerCase()));
  const parts = new Map<string, Person | undefined>();
  for (const { item, text } of items) {
    if (item.category !== "name") continue;
    for (const tok of text.match(NAME_TOKEN) ?? []) {
      for (const p of [tok, ...tok.split(/[-]/)]) {
        const w = p.replace(/['’]s$|[.'’]+$/g, "");
        if (w.length < 3 || !/^\p{Lu}/u.test(w) || titleSet.has(w.toLowerCase())) continue;
        if (!parts.has(w) || item.person === "patient") parts.set(w, item.person ?? undefined);
      }
    }
  }
  for (const [w, person] of parts) {
    for (const d of docs) {
      for (const h of findAll(d.text, w)) {
        if (isEponymUse(d.text, h.start, h.end, w)) continue;
        cands.push({ doc: d.id, ...h, text: w, category: "name", person, source: "expanded" });
      }
    }
  }

  // 4. The reviewer's additions (and accepted M1 suggestions).
  for (const a of edits.add) {
    const d = byId.get(a.doc);
    if (!d || d.text.slice(a.start, a.end) !== a.text) continue;
    cands.push({ doc: a.doc, start: a.start, end: a.end, text: a.text, category: a.category, source: a.source });
  }

  // 5. Merge overlaps within each document.
  const spans: Span[] = [];
  for (const d of docs) {
    const list = cands.filter((c) => c.doc === d.id).sort((a, b) => a.start - b.start || b.end - a.end);
    let cur: (Candidate & { sources: Set<Source>; len: number }) | undefined;
    const flush = () => {
      if (!cur) return;
      spans.push({
        id: `${d.id}:${cur.start}-${cur.end}`,
        doc: d.id,
        start: cur.start,
        end: cur.end,
        text: d.text.slice(cur.start, cur.end),
        category: cur.category,
        person: cur.person,
        sources: [...cur.sources],
        entity: "",
      });
      cur = undefined;
    };
    for (const c of list) {
      if (cur && c.start < cur.end) {
        cur.sources.add(c.source);
        // The longest find decides the category; a reviewer's choice always wins.
        const len = c.end - c.start;
        if (c.source === "reviewer" || c.source === "m1" || (len > cur.len && !cur.sources.has("reviewer"))) {
          cur.category = c.category;
          cur.person = c.person ?? cur.person;
          cur.len = len;
        }
        if (!cur.person && c.person) cur.person = c.person;
        cur.end = Math.max(cur.end, c.end);
        continue;
      }
      flush();
      cur = { ...c, sources: new Set([c.source]), len: c.end - c.start };
    }
    flush();
  }

  // 6. The reviewer kept some text: it stays as written.
  for (const k of edits.keep) {
    for (const s of spans) {
      if (s.doc === k.doc && s.start < k.end && s.end > k.start && s.text === k.text) s.kept = { by: k.by, at: k.at, reason: k.reason };
    }
  }

  assignEntities(spans, docs);
  return { spans, dropped };
}

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Name tokens that identify a person: no initials, no titles, no possessive. */
export function nameTokens(s: string): string[] {
  const { titles } = getRules();
  const titleSet = new Set(titles.map((t) => t.toLowerCase()));
  return (s.match(NAME_TOKEN) ?? [])
    .flatMap((t) => t.split("-"))
    .map((t) => norm(t.replace(/['’]s$|[.'’]+$/g, "")))
    .filter((t) => t.length >= 2 && !titleSet.has(t));
}

/** Gives spans of the same person, date or number the same entity id, in order of first appearance. */
function assignEntities(spans: Span[], docs: Doc[]) {
  const docLang = new Map(docs.map((d) => [d.id, isSpanish(d.text) ? "es" : "en"] as const));
  const ordered = [...spans].sort((a, b) => docs.findIndex((d) => d.id === a.doc) - docs.findIndex((d) => d.id === b.doc) || a.start - b.start);

  // People: the longest names first make the entities; a shorter name joins the one that contains all its parts.
  const people: { id: string; tokens: Set<string>; person?: Person; count: number }[] = [];
  const names = ordered.filter((s) => s.category === "name");
  const bySize = [...names].sort((a, b) => nameTokens(b.text).length - nameTokens(a.text).length);
  for (const s of bySize) {
    const toks = nameTokens(s.text);
    const fits = people.filter((p) => toks.length && toks.every((t) => p.tokens.has(t)));
    let p = fits.length === 1 ? fits[0] : fits.find((f) => f.person === "patient") ?? fits.sort((a, b) => b.count - a.count)[0];
    if (!p) {
      p = { id: `name:${people.length + 1}`, tokens: new Set(toks), person: s.person, count: 0 };
      people.push(p);
    }
    p.count++;
    s.entity = p.id;
    if (!s.person && p.person) s.person = p.person;
  }

  for (const s of ordered) {
    if (s.category === "name") continue;
    if (s.category === "date") {
      const d = parseDate(s.text, docLang.get(s.doc) === "es");
      s.entity = `date:${d?.iso ?? norm(s.text).replace(/\s+/g, " ")}`;
    } else if (s.category === "fax" || s.category === "phone") {
      s.entity = `phone:${s.text.replace(/\D/g, "") || norm(s.text)}`;
    } else {
      s.entity = `${s.category}:${norm(s.text).replace(/[^\p{L}\p{N}]+/gu, "")}`;
    }
  }
}

/** A rough language test, so "3/11/2026" in a Spanish note is read as 3 November. */
export function isSpanish(text: string): boolean {
  const hits = text.match(/\b(paciente|consulta|fecha|historia|examen|diagn[oó]stico|médic[oa]|años|refiere)\b/gi);
  return (hits?.length ?? 0) >= 3;
}
