/**
 * Step 4 of the pipeline (plain code): write the de-identified text.
 *
 *   tags        [NAME_1], [DATE_3], [PHONE_1]: one number per person, date or number, the same
 *               in every document of the batch. Safe Harbor: every date is removed.
 *   surrogates  realistic stand-ins: made-up names (each real name part always maps to the same
 *               made-up part, so a family keeps one surname), dates moved by one shift for the
 *               whole batch, numbers with the same shape. Shifted dates are NOT Safe Harbor;
 *               use them only under an expert determination.
 *
 * In both modes an age of 90 or more becomes "90+" and a ZIP code keeps its first three digits
 * ("627**"), or "000**" for the three-digit areas HHS lists as too small.
 *
 * The replacements come from a random generator seeded with the batch id, so a rerun gives the
 * same output. The key (what each tag stands for) is kept apart from the output.
 */
import { createHash } from "node:crypto";
import { shiftDate } from "./dates";
import { getRules } from "./rules";
import { isSpanish } from "./spans";
import type { Category, Doc, Key, Mode, Span } from "./types";

export const TAG_LABELS: Record<Category, string> = {
  name: "NAME",
  street_address: "ADDRESS",
  city_or_place: "PLACE",
  zip: "ZIP",
  facility: "FACILITY",
  employer_or_school: "EMPLOYER",
  date: "DATE",
  age_over_89: "AGE",
  phone: "PHONE",
  fax: "FAX",
  email: "EMAIL",
  ssn: "SSN",
  medical_record_number: "MRN",
  health_plan_id: "PLAN_ID",
  account_number: "ACCOUNT",
  license_number: "LICENSE",
  vehicle_id: "VEHICLE",
  device_id: "DEVICE",
  url: "URL",
  ip_address: "IP",
  other_unique_id: "ID",
};

/** mulberry32: a small seeded random generator. */
function rng(seed: string) {
  let a = parseInt(createHash("sha256").update(seed).digest("hex").slice(0, 8), 16);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The date shift for a batch: between 30 and 365 days back, never 0. */
export function dateShift(seed: string): number {
  return -(30 + Math.floor(rng(`${seed}:shift`)() * 336));
}

const STREET_WORDS = /^(street|st|avenue|ave|lane|ln|road|rd|drive|dr|court|ct|terrace|ter|parkway|pkwy|boulevard|blvd|way|place|pl|circle|cir|highway|hwy|route|suite|ste|apt|apartment|unit|building|bldg|floor|fl|po|box|calle|avenida|n|s|e|w|ne|nw|se|sw|north|south|east|west)\.?$/i;
const PLACE_KEEP = /^(hospital|medical|center|centre|clinic|clinics|cl[ií]nica|health|healthcare|partners|family|medicine|pediatrics|cardiology|associates|imaging|rehabilitation|rehab|counseling|group|research|regional|community|comunitaria|general|county|university|memorial|foot|ankle|and|of|the|del|de|la|el|electrophysiology|emergency|department|care|urgent|lab|laboratory|laboratories|pharmacy|nursing|home|surgery|surgical|institute|st\.?|saint|public|library|elementary|school|preschool|high|middle|academy|college|distribution|warehouse|company|inc\.?|llc|transportes|norte|sur|services|practice|physicians|specialists|orthopedics|neurology|oncology|dental|vision|eye|children'?s|women'?s)$/i;

/** Builds the replacement for every entity in the batch, in order of first appearance. */
export function buildKey(batchId: string, spans: Span[], docs: Doc[]): Key {
  const shift = dateShift(batchId);
  const counters: Partial<Record<Category, number>> = {};
  const replacements: Key["replacements"] = {};
  const order = [...spans].filter((s) => !s.kept).sort((a, b) => docs.findIndex((d) => d.id === a.doc) - docs.findIndex((d) => d.id === b.doc) || a.start - b.start);
  const gen = new Surrogates(batchId);
  // The same made-up names as the output (see nameMap), so the key matches what the reader sees.
  const surnames = surnameParts(spans, docs);
  gen.names = nameMap(spans, surnames, batchId);
  gen.surnames = surnames;
  const spanish = new Map(docs.map((d) => [d.id, isSpanish(d.text)]));
  for (const s of order) {
    if (replacements[s.entity]) continue;
    const label = TAG_LABELS[s.category];
    counters[s.category] = (counters[s.category] ?? 0) + 1;
    const tag = s.category === "age_over_89" ? "90+" : s.category === "zip" ? zip3(s.text) : `[${label}_${counters[s.category]}]`;
    replacements[s.entity] = { tag, surrogate: gen.make(s, shift, spanish.get(s.doc) ?? false, tag), category: s.category };
  }
  return { dateShiftDays: shift, replacements };
}

function zip3(zip: string): string {
  const d = zip.replace(/\D/g, "").slice(0, 3);
  if (d.length < 3) return "[ZIP]";
  return getRules().restrictedZip3.includes(d) ? "000**" : `${d}**`;
}

export type RenderContext = { key: Key; mode: Mode; docs: Doc[]; batchId: string; surnames: Set<string>; names: Map<string, string> };

export function renderContext(spans: Span[], key: Key, mode: Mode, docs: Doc[], batchId: string): RenderContext {
  const surnames = surnameParts(spans, docs);
  return { key, mode, docs, batchId, surnames, names: nameMap(spans, surnames, batchId) };
}

/** The parts of a name ("Margaret A. Okafor" gives Margaret, A, Okafor), each marked first or last name. */
function nameParts(text: string, surnames: Set<string>): { core: string; kind: "first" | "last" | "initial" }[] {
  const real = text.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const out: { core: string; kind: "first" | "last" | "initial" }[] = [];
  for (const w of real)
    for (const part of w.split("-")) {
      const m = part.match(/^(\p{L}+)(['’]s)?(\.?)$/u);
      if (!m) continue;
      const core = m[1];
      if (core.length === 1) out.push({ core, kind: "initial" });
      else out.push({ core, kind: (real.length > 1 && w === real[real.length - 1]) || surnames.has(core.toLowerCase()) ? "last" : "first" });
    }
  return out;
}

/**
 * One made-up name per real name part for the whole batch, with no two real parts sharing a made-up one
 * (a hash pick from a short list gave the patient, his wife's maiden name and his doctor the same surname).
 * Parts are assigned in a fixed order from a seeded start, so the same batch always gets the same names.
 * Once a list is used up, names repeat.
 */
function nameMap(spans: Span[], surnames: Set<string>, seed: string): Map<string, string> {
  const { firstNames, lastNames } = getRules().surrogates;
  const lists = { first: firstNames, last: lastNames, initial: "ABCDEFGHJKLMNPRSTW".split("") };
  const keys = new Set<string>();
  for (const s of spans) if (s.category === "name") for (const p of nameParts(s.text, surnames)) keys.add(`${p.kind}:${p.core.toLowerCase()}`);
  const map = new Map<string, string>();
  const used = { first: new Set<string>(), last: new Set<string>(), initial: new Set<string>() };
  for (const k of [...keys].sort()) {
    const [kind, word] = k.split(":") as ["first" | "last" | "initial", string];
    const list = lists[kind];
    const start = parseInt(createHash("sha256").update(`${seed}:${kind}:${word}`).digest("hex").slice(0, 8), 16) % list.length;
    let pick = list[start];
    for (let i = 0; i < list.length; i++) {
      const c = list[(start + i) % list.length];
      if (!used[kind].has(c.toLowerCase()) && c.toLowerCase() !== word) { pick = c; break; }
    }
    used[kind].add(pick.toLowerCase());
    map.set(k, pick);
  }
  return map;
}

/** The text that replaces one span. Names and dates are worked out per span (their parts and formats differ). */
export function replacement(s: Span, ctx: RenderContext): string {
  const r = ctx.key.replacements[s.entity];
  if (!r) return `[${TAG_LABELS[s.category]}]`;
  if (ctx.mode === "tags") return r.tag;
  if (s.category === "name") return new Surrogates(ctx.batchId).name(s.text, ctx.surnames, ctx.names);
  if (s.category === "date") {
    const spanish = isSpanish(ctx.docs.find((d) => d.id === s.doc)?.text ?? "");
    return shiftDate(s.text, ctx.key.dateShiftDays, spanish) ?? r.tag;
  }
  return r.surrogate;
}

/** Writes one document with its spans replaced. Marks say where each replacement is in the output. */
export function render(doc: Doc, spans: Span[], ctx: RenderContext): { text: string; marks: { start: number; end: number; span: string }[] } {
  const list = spans.filter((s) => s.doc === doc.id && !s.kept).sort((a, b) => a.start - b.start);
  let out = "";
  let pos = 0;
  const marks: { start: number; end: number; span: string }[] = [];
  for (const s of list) {
    if (s.start < pos) continue;
    out += doc.text.slice(pos, s.start);
    const rep = replacement(s, ctx);
    marks.push({ start: out.length, end: out.length + rep.length, span: s.id });
    out += rep;
    pos = s.end;
  }
  out += doc.text.slice(pos);
  return { text: out, marks };
}

/**
 * Which name parts are surnames, so "Okafor" maps to the same made-up surname everywhere:
 * the last part of every full name in the batch, and any part written after a title ("Mr. Bennett").
 */
function surnameParts(spans: Span[], docs: Doc[]): Set<string> {
  const { titles } = getRules();
  const out = new Set<string>();
  for (const s of spans) {
    if (s.category !== "name") continue;
    const words = s.text.split(/\s+/).filter((w) => /\p{L}{2}/u.test(w));
    if (words.length > 1) for (const part of words[words.length - 1].split("-")) out.add(part.replace(/['’]s$|[.,]$/g, "").toLowerCase());
  }
  // Only a lone word after a title ("Mr. Bennett"), not the first name in "Dr. Susan Kowalski".
  const re = new RegExp(`\\b(?:${titles.join("|")})\\.?\\s+(\\p{Lu}[\\p{L}'’-]+)(?![\\p{L}'’-]|\\s+\\p{Lu}\\p{L})`, "gu");
  for (const d of docs) for (const m of d.text.matchAll(re)) for (const part of m[1].split("-")) out.add(part.toLowerCase());
  return out;
}

class Surrogates {
  names = new Map<string, string>();
  surnames = new Set<string>();
  private r: () => number;
  private seed: string;
  constructor(seed: string) {
    this.seed = seed;
    this.r = rng(seed);
  }
  /** A stable pick from a list for a given word: the same real word always gets the same made-up word. */
  private pick(list: string[], word: string, salt: string) {
    const h = parseInt(createHash("sha256").update(`${this.seed}:${salt}:${word.toLowerCase()}`).digest("hex").slice(0, 8), 16);
    return list[h % list.length];
  }
  private digits(word: string, salt: string) {
    const r = rng(`${this.seed}:${salt}:${word}`);
    return word.replace(/[0-9]/g, () => String(Math.floor(r() * 10))).replace(/[A-Z]/g, () => String.fromCharCode(65 + Math.floor(r() * 26))).replace(/[a-z]/g, () => String.fromCharCode(97 + Math.floor(r() * 26)));
  }

  name(text: string, surnames: Set<string>, names: Map<string, string> = new Map()): string {
    const { firstNames, lastNames } = getRules().surrogates;
    const words = text.split(/(\s+)/);
    const real = words.filter((w) => /\p{L}/u.test(w));
    return words
      .map((w) => {
        if (!/\p{L}/u.test(w)) return w;
        return w
          .split("-")
          .map((part) => {
            const m = part.match(/^(\p{L}+)(['’]s)?(\.?)$/u);
            if (!m) return part;
            const [, core, poss = "", dot] = m;
            if (core.length === 1) return `${names.get(`initial:${core.toLowerCase()}`) ?? this.pick("ABCDEFGHJKLMNPRSTW".split(""), core, "initial")}${dot}`;
            const isLast = real.length > 1 && w === real[real.length - 1];
            const surname = isLast || surnames.has(core.toLowerCase());
            const made = names.get(`${surname ? "last" : "first"}:${core.toLowerCase()}`) ?? this.pick(surname ? lastNames : firstNames, core, surname ? "last" : "first");
            const cased = core === core.toUpperCase() && core.length > 1 ? made.toUpperCase() : made;
            return `${cased}${poss}${dot}`;
          })
          .join("-");
      })
      .join("");
  }

  /** A stand-in that is never the same as the original (a random "Route 9" could come out "Route 9"). */
  make(s: Span, shift: number, spanish: boolean, tag: string): string {
    const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    let out = this.makeOnce(s, shift, spanish, tag, "");
    for (let i = 1; i < 6 && norm(out) === norm(s.text); i++) out = this.makeOnce(s, shift, spanish, tag, `#${i}`);
    return norm(out) === norm(s.text) ? tag : out;
  }

  private makeOnce(s: Span, shift: number, spanish: boolean, tag: string, salt: string): string {
    const { streets, cities, places } = getRules().surrogates;
    const t = s.text;
    const seedText = `${t}${salt}`;
    switch (s.category) {
      case "name":
        return this.name(t, this.surnames, this.names);
      case "date":
        return shiftDate(t, shift, spanish) ?? tag;
      case "age_over_89":
        return "90+";
      case "zip":
        return tag;
      case "street_address":
        return t
          .split(/(\s+|,)/)
          .map((w) => (/\d/.test(w) ? this.digits(w, `addr${salt}`) : /^\p{Lu}/u.test(w) && !STREET_WORDS.test(w) ? this.pick(streets, `${w}${salt}`, "street") : w))
          .join("");
      case "city_or_place":
        return this.pick(cities, seedText, "city");
      case "facility":
      case "employer_or_school": {
        let changed = false;
        const out = t
          .split(/(\s+)/)
          .map((w) => {
            const m = w.match(/^(\p{L}[\p{L}.]*)(['’]s)?([,.]?)$/u);
            if (!m || PLACE_KEEP.test(m[1]) || !/^\p{Lu}/u.test(m[1])) return w;
            changed = true;
            return `${this.pick(places, `${m[1]}${salt}`, "place")}${m[2] ?? ""}${m[3]}`;
          })
          .join("");
        if (changed) return out;
        // Every word is a generic word ("County General"): swap the first one for a made-up place.
        return t.replace(/^\p{L}+/u, this.pick(places, seedText, "place"));
      }
      case "phone":
      case "fax": {
        const d = t.replace(/\D/g, "");
        if (d.length < 10) return tag;
        // Area code stays a plausible 3 digits; the number becomes a 555-01xx number, which is reserved for fiction.
        let i = 0;
        const fake = `${this.digits("NNN".replace(/N/g, "0"), `area:${d}`).replace(/^0/, "2")}55501${this.digits("00", `line:${d}`)}`;
        const tail = d.length > 10 ? this.digits(d.slice(10), "ext") : "";
        const all = (d.length > 10 && t.trim().startsWith("+1") ? "1" : "") + fake + tail;
        return t.replace(/\d/g, () => all[i++] ?? "0");
      }
      case "email":
        return `${this.pick(["patient", "person", "contact", "user"], t, "email")}${Math.floor(this.r() * 900 + 100)}@example.org`;
      case "url":
        return t.startsWith("@") ? `@user_${Math.floor(this.r() * 9000 + 1000)}` : `https://example.org/${this.digits("aaaaaa", t)}`;
      case "ip_address":
        return `192.0.2.${Math.floor(this.r() * 250) + 1}`;
      case "ssn":
        return `9${this.digits("00", t)}-${this.digits("00", `${t}b`)}-${this.digits("0000", `${t}c`)}`;
      default:
        return /[A-Za-z0-9]/.test(t) && !/^\p{L}+(\s\p{L}+)*$/u.test(t) ? this.digits(t, `${s.category}${salt}`) : tag;
    }
  }
}
