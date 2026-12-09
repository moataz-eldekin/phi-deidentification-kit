// Shared types used by the server and the browser.

export type Credential = "MD" | "DO" | "NP" | "PA" | "RN" | "Other";

/** admin manages accounts; provider = a reviewer who adds documents and approves the de-identified text. */
export type Role = "admin" | "provider";

export type ProviderProfile = {
  credentials: Credential;
  specialty: string;
  npi?: string;
};

/** A logged-in account as the app sees it (never includes the password hash). */
export type User = {
  id: string;
  role: Role;
  email: string;
  name: string;
  createdAt: string;
} & Partial<ProviderProfile>;

/** A reviewer account: a user with a profile. */
export type Provider = User & ProviderProfile & { role: "provider" };

/** What is saved in data/accounts.json. */
export type StoredAccount = User & { passwordHash: string };

/** A friendly error that is safe to show in the UI. */
export type AppError = {
  title: string;
  message: string;
  status?: number | null;
  code?: string;
  requestId?: string;
};

/** One request made to Sully, recorded for the developer panel. */
export type ApiCall = {
  id: string;
  label: string;
  method: string;
  path: string;
  requestHeaders: Record<string, string>;
  requestBody?: string; // truncated for display
  status: number | null;
  ok: boolean;
  latencyMs: number;
  requestId?: string;
  responsePreview?: string;
  error?: string;
  curl: string;
  demo: boolean;
  note?: string;
  usage?: { promptTokens: number; completionTokens: number };
  at: string;
};

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

// ---------- Identifiers ----------

/** The kinds of identifier the app removes: the 18 HIPAA Safe Harbor identifiers, split the way a reviewer reads them. */
export type Category =
  | "name"
  | "street_address"
  | "city_or_place"
  | "zip"
  | "facility"
  | "employer_or_school"
  | "date"
  | "age_over_89"
  | "phone"
  | "fax"
  | "email"
  | "ssn"
  | "medical_record_number"
  | "health_plan_id"
  | "account_number"
  | "license_number"
  | "vehicle_id"
  | "device_id"
  | "url"
  | "ip_address"
  | "other_unique_id";

export type Person = "patient" | "relative_or_household" | "clinician_or_staff" | "other";

/**
 * pattern   found by a plain-code pattern (phone, date, email, ID formats)
 * sully     found by Sully Text to JSON, then located in the text by plain code
 * expanded  another place the same name or ID appears (plain code)
 * reviewer  added by the reviewer
 * m1        suggested by the M1 leak review and accepted by the reviewer
 */
export type Source = "pattern" | "sully" | "expanded" | "reviewer" | "m1";

/** One stretch of text to replace. Offsets are into the document's original text. */
export type Span = {
  id: string;
  doc: string;
  start: number;
  end: number;
  text: string;
  category: Category;
  person?: Person;
  sources: Source[];
  /** Spans of the same thing (the same person, number or date) share an entity, so they get the same replacement. */
  entity: string;
  /** The reviewer kept this text: it is not an identifier. */
  kept?: { by: string; at: string; reason?: string };
};

/** Something Text to JSON returned that plain code did not use, with the reason. Shown to the reviewer. */
export type Dropped = { doc: string; text: string; category: string; reason: string };

/** Text the M1 leak review thinks could still identify someone in the de-identified output. */
export type Suggestion = {
  id: string;
  doc: string;
  /** The words as they appear in the de-identified text M1 read. */
  quote: string;
  reason: string;
  category: Category;
  /** Where the words are in the original text, if plain code found them there. */
  start?: number;
  end?: number;
  status: "open" | "accepted" | "rejected";
};

/** A plain-code check that runs on the output. */
export type CheckId = "patterns" | "names" | "numbers" | "dates" | "ages" | "keep" | "review";
export type CheckResult = { id: CheckId; label: string; pass: boolean; detail: string; items?: { doc: string; text: string }[] };

export type Mode = "tags" | "surrogates";

/** The replacement for each entity, and the date shift. This is the re-identification key: keep it apart from the output. */
export type Key = {
  dateShiftDays: number;
  replacements: Record<string, { tag: string; surrogate: string; category: Category }>;
};

/** One document written out, with where each replacement sits in the output. */
export type Output = { doc: string; text: string; marks: { start: number; end: number; span: string }[] };

export type Result = {
  spans: Span[];
  outputs: Record<Mode, Output[]>;
  dropped: Dropped[];
  suggestions: Suggestion[];
  key: Key;
  checks: CheckResult[];
  /** Plain-code note when the M1 leak review was skipped or failed (the run still finishes). */
  reviewNote?: string;
};

/** Reviewer changes, matched to spans by document and position. */
export type Edits = {
  add: { doc: string; start: number; end: number; text: string; category: Category; source: "reviewer" | "m1"; by: string; at: string }[];
  keep: { doc: string; start: number; end: number; text: string; by: string; at: string; reason?: string }[];
};

// ---------- Documents and batches ----------

export type Doc = { id: string; name: string; text: string };

export type Step<T> = {
  status: "idle" | "running" | "done" | "error";
  startedAt?: string;
  finishedAt?: string;
  progress?: string;
  error?: AppError;
  result?: T;
};

/** A set of documents de-identified together, so the same person gets the same replacement in all of them. */
export type Batch = {
  id: string;
  createdAt: string;
  updatedAt: string;
  demo: boolean;
  provider: { id: string; name: string; credentials: Credential; specialty: string };
  title: string;
  docs: Doc[];
  mode: Mode;
  /** Sample slug, if this batch is one of the shipped samples. */
  sample?: string;
  sourceName?: string;
  /** Raw Text to JSON output per chunk of text, keyed by a hash of the chunk. Reused on a rerun. */
  cache?: Record<string, unknown>;
  /** M1's raw leak review reply (it only ever saw the tagged output). Kept so a sample run can be recorded for demo mode. */
  review?: unknown;
  run: Step<Result>;
  /** The reviewer's changes. Kept across reruns and applied on top of what the app finds. */
  edits: Edits;
  approved?: { by: string; at: string; mode: Mode };
  calls: ApiCall[];
};
