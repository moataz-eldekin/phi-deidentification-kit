/**
 * Step 1 of the pipeline: plain-code patterns for identifiers that have a fixed shape.
 * Free, instant and the same every time. Sully Text to JSON finds the rest (names, places,
 * facilities, spoken numbers, dates written in words), and both lists are merged in spans.ts.
 *
 * Every pattern is written to miss clinical numbers on purpose: blood pressure (138/84),
 * strength (5/5), murmur grades (2/6), pain scores (6/10), fractions of a tablet (1/2),
 * visual acuity (20/32) and doses are never dates or IDs.
 */
import type { Category } from "./types";

export type Hit = { start: number; end: number; text: string; category: Category };

const STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR";
const MONTHS_EN = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const MONTHS_ES = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";

/** Words before a short m/d date ("on 11/29", "by 12/1"). Without one, "5/5" or "2/6" stays a clinical number. */
const DATE_LEAD = "(?:on|since|until|till|from|by|through|thru|dated|after|before|el|del|desde|hasta)";

type Rule = { category: Category; re: RegExp; group?: number; test?: (m: RegExpExecArray, text: string) => boolean };

const validMd = (mo: string, d: string) => +mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31;

/** Words that say what kind of place it is. A facility name needs at least one other capitalized word ("Pinecrest"). */
const FACILITY_END =
  "Hospital|Medical Center|Health Center|Medical Group|Health System|Healthcare|Clinic|Pediatrics|Associates|Partners|Imaging|Rehabilitation|Counseling Group|Cardiology|Family Medicine|Internal Medicine|Electrophysiology|Urgent Care|Surgery Center|Nursing Home|Preschool|Elementary|Middle School|High School|Library";
const GENERIC_WORDS = new Set(
  "the a an and of at for in to with st st. saint general county regional community university memorial medical health healthcare center centre clinic family internal medicine pediatric pediatrics children's women's primary urgent care emergency department hospital imaging clinical research partners associates group rehabilitation rehab counseling cardiology surgical surgery nursing home public school elementary preschool library diabetes heart cancer sleep pain wound spine vascular kidney lung liver eye vision dental orthopedic orthopedics neurology oncology behavioral mental women men veterans va main north south east west central new old outpatient inpatient day night ambulatory specialty specialist physical therapy occupational speech hearing allergy dermatology gastroenterology endocrinology rheumatology urology obstetrics gynecology psychiatry psychology radiology laboratory lab pharmacy infusion dialysis transplant trauma burn stroke breast fertility weight bariatric hospice palliative senior adult youth student employee occupational".split(" "),
);
const hasProperWord = (phrase: string) => phrase.split(/\s+/).some((w) => /^\p{Lu}/u.test(w) && !GENERIC_WORDS.has(w.toLowerCase().replace(/[.,]$/, "")));

const RULES: Rule[] = [
  // Email before URL so the domain is not read as a link.
  { category: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { category: "url", re: /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+[^\s<>"')\].,;:]/gi },
  // A bare domain with a path (pacs.example.com/viewer?study=1).
  { category: "url", re: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|edu|gov|io|health|us)\/[^\s<>"')\]]*[^\s<>"')\].,;:]/gi },
  // Social media handles (@faith.finds.calm). The look-behind skips the @ inside an email.
  { category: "url", re: /(?<![\w.@])@[A-Za-z0-9_](?:[A-Za-z0-9_.]*[A-Za-z0-9_])?/g, test: (m) => m[0].length >= 4 },
  { category: "ssn", re: /\b\d{3}-\d{2}-\d{4}\b/g },
  {
    category: "ip_address",
    re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    test: (m) => m[0].split(".").every((p) => +p <= 255),
  },
  // US phone and fax numbers, with an optional +1 and extension.
  {
    category: "phone",
    re: /(?:\+1[\s.-]?)?(?:\(\d{3}\)\s?|\b\d{3}[\s.-])\d{3}[\s.-]\d{4}\b(?:\s*(?:ext\.?|x)\s*\d{1,5})?/gi,
  },
  // Dates with a year: 11/18/2026, 6/17/1949, 12-01-26, 2026-11-27.
  {
    category: "date",
    re: /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g,
    test: (m) => validMd(m[1], m[2]) || validMd(m[2], m[1]),
  },
  { category: "date", re: /\b(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g },
  // Month name dates: "Jan 6, 1979", "December 2, 2026", "6 Jan 1979", "March 2024".
  { category: "date", re: new RegExp(`\\b(?:${MONTHS_EN})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`, "g") },
  { category: "date", re: new RegExp(`\\b\\d{1,2}\\s+(?:${MONTHS_EN})\\.?,?\\s+\\d{4}\\b`, "g") },
  { category: "date", re: new RegExp(`\\b(?:${MONTHS_EN})\\.?\\s+(?:of\\s+)?\\d{4}\\b`, "g") },
  // A month on its own after a time word ("a breakup in August", "since March", "en agosto"). Full month names only,
  // capitalized in English, so "may" the verb and "Mar" in a heading stay.
  {
    category: "date",
    re: new RegExp(`\\b(?:in|since|until|till|by|during|last|this|next|early|late|mid|en|desde|hasta|de)[ -]+(January|February|March|April|May|June|July|August|September|October|November|December|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\\b(?!\\s+\\d)(?![ -]+de\\s+\\d)`, "g"),
    group: 1,
  },
  { category: "date", re: new RegExp(`\\b(?:Jan(?:uary)?|Feb(?:ruary)?|March|Apr(?:il)?|June|July|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?!\\s*(?:mg|mcg|g|units?|%))`, "g") },
  // Spanish: "22 de febrero de 1967", "5 de noviembre".
  { category: "date", re: new RegExp(`\\b\\d{1,2}\\s+de\\s+(?:${MONTHS_ES})(?:\\s+(?:de|del)\\s+\\d{4})?\\b`, "gi") },
  // Short m/d dates only after a date word: "on 11/29", "by 12/1".
  {
    category: "date",
    re: new RegExp(`\\b${DATE_LEAD}\\s+((\\d{1,2})/(\\d{1,2}))\\b(?![/.]\\d)`, "gi"),
    group: 1,
    test: (m) => validMd(m[2], m[3]),
  },
  // ZIP code after a state: "IL 62704", "CA 92173-1234".
  { category: "zip", re: new RegExp(`\\b(?:${STATES}),?\\s+(\\d{5}(?:-\\d{4})?)\\b`, "g"), group: 1 },
  // Ages of 90 and over: "94-year-old", "age 94", "Age: 101", "94 yo", "94 años".
  { category: "age_over_89", re: /\b(9\d|1[01]\d)(?=[\s-]*(?:years?[\s-]*old|year-old|yrs?\b|yo\b|y\/o|y\.o\.|años))/gi },
  { category: "age_over_89", re: /\b(?:age|aged|edad)[:\s]+(9\d|1[01]\d)\b/gi, group: 1 },
  // Labelled numbers. The label decides the category; only the number is removed.
  {
    category: "medical_record_number",
    re: /\b(?:MRN|Medical record(?: number)?|Med rec|Chart(?: number| no\.?| #)|Expediente|Client ID|Patient ID)[\s#:.]*([A-Z0-9][A-Z0-9-]{3,})\b/gi,
    group: 1,
  },
  { category: "health_plan_id", re: /\b(?:member ID|member|subscriber(?: ID)?|policy(?: number| no\.?| #)?|Medicaid ID|Medicare ID|n[uú]mero)[\s#:.]*([A-Z0-9][A-Z0-9-]{4,})\b/gi, group: 1, test: (m) => /\d/.test(m[1]) },
  { category: "account_number", re: /\b(?:Account|Acct|Accession|Visit|Encounter|FIN|Claim)[\s#:.]*([A-Z0-9][A-Z0-9-]{4,})\b/gi, group: 1, test: (m) => /\d{3}/.test(m[1]) },
  { category: "license_number", re: /\b(?:NPI|DEA|license|licence|lic\.?)[\s#:.]*((?:[A-Z]{2,5}\s)?[A-Z0-9]{0,3}\d{5,})\b/gi, group: 1 },
  { category: "device_id", re: /\b(?:serial(?: number| no\.?| #)?|S\/N|SN|UDI)[\s#:.]*((?:\(\d{2}\)[A-Z0-9]+)+|[A-Z0-9][A-Z0-9-]{4,})/gi, group: 1, test: (m) => /\d/.test(m[1]) },
  { category: "vehicle_id", re: /\b(?:plate|license plate|VIN)[\s#:.]*([A-Z0-9]{5,17})\b/gi, group: 1, test: (m) => /\d/.test(m[1]) && /[A-Z]/i.test(m[1]) },
  { category: "other_unique_id", re: /\b(?:study ID|subject ID|ID)(?:\s+is)?[\s#:.]*([A-Z0-9][A-Z0-9-]{4,})\b/gi, group: 1, test: (m) => /\d{3}/.test(m[1]) },
  // A facility name in a letterhead or a referral ("Pinecrest Imaging Associates"). Text to JSON finds most of
  // them; this catches the ones it misses. Case-sensitive, so an all-caps heading is never read as a name.
  {
    category: "facility",
    re: new RegExp(`(?<![\\p{L}])(?:\\p{Lu}[\\p{Ll}'’.][\\p{L}'’.-]*[ \\t]+){1,3}(?:${FACILITY_END})(?![\\p{L}])`, "gu"),
    test: (m) => hasProperWord(m[0].replace(new RegExp(`(?:${FACILITY_END})$`), "")) && !/^(?:Dr|Mr|Mrs|Ms|Patient|Seen|Referred|Discharged|Admitted|Called|Follow)\b/.test(m[0]),
  },
];

/** Every pattern hit in the text. Overlaps are left for spans.ts to merge. */
export function findPatterns(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(text))) {
      if (rule.test && !rule.test(m, text)) continue;
      const g = rule.group ?? 0;
      const value = m[g];
      if (!value) continue;
      const start = m.index + (g ? m[0].lastIndexOf(value) : 0);
      let category = rule.category;
      // A number labelled Fax is a fax number.
      if (category === "phone" && /\bfax\b[^\n]{0,12}$/i.test(text.slice(Math.max(0, start - 16), start))) category = "fax";
      hits.push({ start, end: start + value.length, text: value, category });
    }
  }
  return hits;
}

/**
 * Years that could show an age of 90 or more: a year on its own at least 90 years ago ("born in 1932").
 * Safe Harbor lets a year stay, except a year that shows an age over 89, so when a batch has an
 * age of 90 or more these years are removed too.
 */
export function oldYearHits(text: string, refYear = new Date().getFullYear()): Hit[] {
  const hits: Hit[] = [];
  for (const m of text.matchAll(/(?<![\d/.-])(1[89]\d{2}|20\d{2})(?![\d/.-]\d)/g)) {
    if (Number(m[1]) > refYear - 90) continue;
    hits.push({ start: m.index!, end: m.index! + m[1].length, text: m[1], category: "date" });
  }
  return hits;
}

/** True if the text is a year on its own ("2016", "in 2016"). Safe Harbor allows years to stay (except for ages over 89). */
export function isYearOnly(s: string): boolean {
  return /^(?:in\s+)?(?:19|20)\d{2}$/i.test(s.trim());
}

/** True for a short number pair that is a clinical value, not a date ("5/5", "2/6", "138/84", "1/2", "6/10"). */
export function isClinicalPair(s: string): boolean {
  const m = s.trim().match(/^(\d{1,3})\/(\d{1,3})$/);
  if (!m) return false;
  return !validMd(m[1], m[2]) || +m[2] === 10 || +m[1] === +m[2];
}
