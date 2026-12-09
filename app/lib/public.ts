import type { Batch } from "./types";

/** What the browser gets: the batch without the raw Text to JSON cache and M1 reply. */
export function publicBatch(b: Batch): Batch {
  return { ...b, cache: undefined, review: undefined };
}
