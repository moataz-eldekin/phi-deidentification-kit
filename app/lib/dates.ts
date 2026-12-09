/**
 * Date parsing and shifting for the "realistic" output (plain code).
 *
 * Every date in a batch moves by the same number of days, so the time between two events
 * stays true (admitted 11/27, discharged 12/03: still 6 days apart). The shifted date keeps
 * the original's format. A date plain code cannot read (a spoken one in a transcript) gets
 * its tag instead of a made-up value.
 */

const EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const EN_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The year used for a date written without one ("12/1", "July 9"). Only the day and month are shown. */
const NO_YEAR = 2025;

type Shape =
  | { kind: "numeric"; order: "md" | "dm"; sep: string; pad: boolean; year: "4" | "2" | "none" }
  | { kind: "iso" }
  | { kind: "monthName"; style: "long" | "short" | "shortDot"; order: "md" | "dm"; comma: boolean; day: boolean; year: boolean; lang: "en" | "es"; suffix: string; upper: boolean }
  | { kind: "monthOnly"; style: "long" | "short"; lang: "en" | "es"; upper: boolean };

export type ParsedDate = { iso: string; y: number; m: number; d: number; shape: Shape; time?: string };

/** A time written after the date ("12/01/2026 08:15", "12/01/2026 at 09:02"). It is kept as written. */
const TIME = /(\s*,?\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AaPp]\.?[Mm]\.?)?)$/;

const monthIndex = (w: string) => {
  const s = w.toLowerCase().replace(/\.$/, "");
  let i = EN.findIndex((m) => m === s || (s.length >= 3 && m.startsWith(s) && (s.length === 3 || s === "sept")));
  if (i >= 0) return { i, lang: "en" as const, style: s.length <= 4 && s !== "june" && s !== "july" && s !== "may" ? ("short" as const) : ("long" as const) };
  i = ES.findIndex((m) => m === s || (s === "setiembre" && m === "septiembre"));
  if (i >= 0) return { i, lang: "es" as const, style: "long" as const };
  return null;
};

const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const valid = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
const fullYear = (y: string) => (y.length === 2 ? (+y > 30 ? 1900 + +y : 2000 + +y) : +y);

/** Reads a written date. `dayFirst` reads 3/11/2026 as 3 November (Spanish notes). */
export function parseDate(raw: string, dayFirst = false): ParsedDate | null {
  const time = raw.trim().match(TIME)?.[1];
  const p = parseDay(time ? raw.trim().slice(0, -time.length) : raw.trim(), dayFirst);
  return p && time ? { ...p, time } : p;
}

function parseDay(s: string, dayFirst: boolean): ParsedDate | null {
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m && valid(+m[1], +m[2], +m[3])) return { iso: iso(+m[1], +m[2], +m[3]), y: +m[1], m: +m[2], d: +m[3], shape: { kind: "iso" } };

  m = s.match(/^(\d{1,2})([/.-])(\d{1,2})(?:\2(\d{4}|\d{2}))?$/);
  if (m) {
    const [a, b] = [+m[1], +m[3]];
    let order: "md" | "dm" = dayFirst ? "dm" : "md";
    if (order === "md" && a > 12 && b <= 12) order = "dm";
    if (order === "dm" && b > 12 && a <= 12) order = "md";
    const mo = order === "md" ? a : b;
    const d = order === "md" ? b : a;
    const y = m[4] ? fullYear(m[4]) : NO_YEAR;
    if (!valid(y, mo, d)) return null;
    const pad = m[1].length === 2 || m[3].length === 2;
    return { iso: m[4] ? iso(y, mo, d) : `--${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`, y, m: mo, d, shape: { kind: "numeric", order, sep: m[2], pad, year: m[4] ? (m[4].length === 4 ? "4" : "2") : "none" } };
  }

  // "Jan 6, 1979", "December 2, 2026", "July 9", "Nov. 30 2026"
  m = s.match(/^([A-Za-z]+\.?)\s+(\d{1,2})(st|nd|rd|th)?(,?)(?:\s+(\d{4}))?$/);
  if (m) {
    const mi = monthIndex(m[1]);
    if (mi) {
      const y = m[5] ? +m[5] : NO_YEAR;
      if (!valid(y, mi.i + 1, +m[2])) return null;
      const style = m[1].endsWith(".") ? "shortDot" : mi.style;
      return { iso: m[5] ? iso(y, mi.i + 1, +m[2]) : `--${String(mi.i + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`, y, m: mi.i + 1, d: +m[2], shape: { kind: "monthName", style, order: "md", comma: m[4] === ",", day: true, year: Boolean(m[5]), lang: mi.lang, suffix: m[3] ?? "", upper: m[1] === m[1].toUpperCase() } };
    }
  }
  // "6 Jan 1979", "22 de febrero de 1967", "5 de noviembre"
  m = s.match(/^(\d{1,2})\s+(?:de\s+)?([A-Za-zé]+\.?)(?:,?\s+(?:de\s+|del\s+)?(\d{4}))?$/i);
  if (m) {
    const mi = monthIndex(m[2]);
    if (mi) {
      const y = m[3] ? +m[3] : NO_YEAR;
      if (!valid(y, mi.i + 1, +m[1])) return null;
      return { iso: m[3] ? iso(y, mi.i + 1, +m[1]) : `--${String(mi.i + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`, y, m: mi.i + 1, d: +m[1], shape: { kind: "monthName", style: mi.style, order: "dm", comma: false, day: true, year: Boolean(m[3]), lang: mi.lang, suffix: "", upper: false } };
    }
  }
  // "March 2024", "marzo de 2024"
  m = s.match(/^([A-Za-z]+\.?)\s+(?:of\s+|de\s+)?(\d{4})$/i);
  if (m) {
    const mi = monthIndex(m[1]);
    if (mi) return { iso: `${m[2]}-${String(mi.i + 1).padStart(2, "0")}`, y: +m[2], m: mi.i + 1, d: 15, shape: { kind: "monthName", style: mi.style, order: "md", comma: false, day: false, year: true, lang: mi.lang, suffix: "", upper: false } };
  }
  // "August"
  const mi = /^[A-Za-z]+$/.test(s) ? monthIndex(s) : null;
  if (mi && s.length >= 3) return { iso: `--${String(mi.i + 1).padStart(2, "0")}`, y: NO_YEAR, m: mi.i + 1, d: 15, shape: { kind: "monthOnly", style: mi.style, lang: mi.lang, upper: false } };
  return null;
}

const cap = (w: string) => w[0].toUpperCase() + w.slice(1);

/** The date moved by `days`, written the same way. Null if plain code cannot read it. */
export function shiftDate(raw: string, days: number, dayFirst = false): string | null {
  const p = parseDate(raw, dayFirst);
  if (!p) return null;
  const day = shiftDay(p, days);
  return day === null ? null : `${day}${p.time ?? ""}`;
}

function shiftDay(p: ParsedDate, days: number): string | null {
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d) + days * 86_400_000);
  const y = t.getUTCFullYear();
  const mo = t.getUTCMonth() + 1;
  const d = t.getUTCDate();
  const sh = p.shape;
  if (sh.kind === "iso") return iso(y, mo, d);
  if (sh.kind === "numeric") {
    const f = (n: number) => (sh.pad ? String(n).padStart(2, "0") : String(n));
    const md = sh.order === "md" ? `${f(mo)}${sh.sep}${f(d)}` : `${f(d)}${sh.sep}${f(mo)}`;
    if (sh.year === "none") return md;
    return `${md}${sh.sep}${sh.year === "4" ? y : String(y).slice(2)}`;
  }
  const monthWord = (i: number, style: string, lang: string) => {
    if (lang === "es") return ES[i];
    if (style === "short") return EN_SHORT[i];
    if (style === "shortDot") return `${EN_SHORT[i]}.`;
    return cap(EN[i]);
  };
  if (sh.kind === "monthOnly") {
    // A month on its own moves with the shift, by whole months.
    const w = monthWord(mo - 1, sh.style, sh.lang);
    return sh.lang === "es" ? w : w;
  }
  const w = monthWord(mo - 1, sh.style, sh.lang);
  const word = sh.upper ? w.toUpperCase() : w;
  if (!sh.day) return sh.lang === "es" ? `${word} de ${y}` : `${word} ${y}`;
  if (sh.lang === "es") return `${d} de ${word}${sh.year ? ` de ${y}` : ""}`;
  if (sh.order === "dm") return `${d} ${word}${sh.year ? ` ${y}` : ""}`;
  return `${word} ${d}${sh.suffix ? ordinal(d) : ""}${sh.year ? `${sh.comma ? "," : ""} ${y}` : ""}`;
}

function ordinal(d: number): string {
  if (d % 100 >= 11 && d % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][d % 10] ?? "th";
}

/** Days between two ISO dates (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}
