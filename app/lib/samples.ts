/**
 * Sample notes in test-data/notes/:
 *   samples.json          title and description of each sample
 *   <slug>.txt            the note (all synthetic: no real patient)
 *   <slug>.key.json       the answer key: every identifier with its position, and clinical words that must stay
 *   <slug>.src.txt        the note with the key marked inline ({{NAME:...}}, [[KEEP:...]]); scripts/build_samples.py writes the two files above from it
 *   <slug>.demo.json      a recorded live run, replayed in demo mode and when the live cap is used up
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { TEST_DATA_DIR } from "./config";

export type SampleNote = { slug: string; title: string; description: string; chars: number };

export type DemoResults = {
  /** Raw Text to JSON output per chunk, keyed by the chunk's hash or its label. */
  chunks: Record<string, unknown>;
  /** The raw M1 leak review reply. */
  review?: unknown;
};

const DIR = path.join(TEST_DATA_DIR, "notes");
const SAFE = /^[a-z0-9-]+$/;

export async function listSamples(): Promise<SampleNote[]> {
  try {
    const list = JSON.parse(await fs.readFile(path.join(DIR, "samples.json"), "utf8")) as Omit<SampleNote, "chars">[];
    return Promise.all(list.filter((s) => SAFE.test(s.slug)).map(async (s) => ({ ...s, chars: (await fs.readFile(path.join(DIR, `${s.slug}.txt`), "utf8")).length })));
  } catch {
    return [];
  }
}

export async function loadSample(slug: string): Promise<{ sample: SampleNote; text: string } | undefined> {
  if (!SAFE.test(slug)) return undefined;
  const sample = (await listSamples()).find((s) => s.slug === slug);
  if (!sample) return undefined;
  return { sample, text: await fs.readFile(path.join(DIR, `${slug}.txt`), "utf8") };
}

export async function demoResults(slug: string | undefined): Promise<DemoResults | undefined> {
  if (!slug || !SAFE.test(slug)) return undefined;
  try {
    const r = JSON.parse(await fs.readFile(path.join(DIR, `${slug}.demo.json`), "utf8")) as Partial<DemoResults>;
    return { chunks: r.chunks ?? {}, review: r.review };
  } catch {
    return undefined;
  }
}
