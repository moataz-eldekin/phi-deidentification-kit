/** Loads config/deid-rules.json (the editable word lists plain code uses). */
import { readFileSync } from "node:fs";
import { RULES_FILE } from "./config";

export type Rules = {
  eponyms: string[];
  clinicalNouns: string[];
  clinicalPrefixes: string[];
  titles: string[];
  /** US states and their abbreviations: a state may stay under Safe Harbor. */
  states: string[];
  /** Insurance plan words: a plan name is not an identifier (the member ID is). */
  payers: string[];
  restrictedZip3: string[];
  surrogates: { firstNames: string[]; lastNames: string[]; streets: string[]; streetTypes: string[]; cities: string[]; places: string[] };
};

let cached: { at: number; rules: Rules } | undefined;

export function getRules(): Rules {
  // Re-read at most every few seconds, so an edit shows up without a restart.
  if (cached && Date.now() - cached.at < 5_000) return cached.rules;
  const rules = JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rules;
  cached = { at: Date.now(), rules };
  return rules;
}
