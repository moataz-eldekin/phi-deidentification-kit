# Notes for coding agents

- Read `../README.md` and `README.md` first. The Sully docs this app follows are in `docs-sully/`.
- Every Sully request is billable. Never retry one automatically. Text to JSON results are cached per chunk, by the hash of the schema and the chunk's text (`lib/extract.ts`, `lib/pipeline.ts`).
- M1 only ever sees the tagged output, documents labelled D1, D2. Never send it the original text or a file name: that is what keeps the review from adding exposure.
- Every removal, merge, replacement and check is plain code (`lib/spans.ts`, `lib/replace.ts`, `lib/checks.ts`). A model never decides what stays in the output; M1 only suggests, and the reviewer decides.
- Patterns must miss clinical numbers (138/84, 5/5, 2/6, 20/32, 1/2 tab). Run `scripts/eval.py --reuse` after any change to `lib/patterns.ts`, `lib/spans.ts` or `config/deid-rules.json`: it costs only the M1 review.
- `.env.local` and `data/` hold keys, accounts and batches (original text and keys included). Never commit them.
- In development, Next.js may keep running old lib code inside `after()`. Restart the dev server after editing `lib/` before re-testing a run.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
