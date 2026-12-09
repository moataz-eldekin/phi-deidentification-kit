import path from "node:path";

/** Local JSON store for accounts, batches and API call logs (gitignored). */
export const DATA_DIR = path.join(process.cwd(), "data");

/** Sample notes shipped with the kit. */
export const TEST_DATA_DIR = path.join(process.cwd(), "test-data");

/** Words and patterns plain code uses (clinical eponyms to keep, restricted ZIP prefixes, surrogate names). Editable. */
export const RULES_FILE = path.join(process.cwd(), "config", "deid-rules.json");

/** A batch can have at most this many documents and characters. */
export const MAX_DOCS = 20;
export const MAX_TOTAL_CHARS = 400_000;
/** Upload size limit. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/**
 * Text to JSON accepts up to 50,000 characters per request. Long documents are split at
 * paragraph breaks into chunks of up to this size; short notes are one request each.
 */
export const CHUNK_CHARS = 12_000;
/** How many chunks are read at the same time. */
export const PARALLEL_CHUNKS = 4;

export type SullyConfig = {
  accountId: string;
  apiKey: string;
  baseUrl: string;
  demo: boolean;
};

/** Reads Sully settings from .env.local. Without an API key the app runs in demo mode. */
export function getSullyConfig(): SullyConfig {
  const apiKey = (process.env.SULLY_API_KEY ?? "").trim();
  const accountId = (process.env.SULLY_ACCOUNT_ID ?? "").trim();
  const baseUrl = ((process.env.SULLY_API_BASE_URL ?? "").trim() || "https://api.sully.ai").replace(/\/+$/, "");
  return { accountId, apiKey, baseUrl, demo: apiKey === "" };
}

export function isDemoMode(): boolean {
  return getSullyConfig().demo;
}
