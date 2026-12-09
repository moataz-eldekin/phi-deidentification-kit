# PHI De-identification app

The Next.js app for the [PHI De-identification Kit](../README.md).

## Setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. Without a Sully key the app runs in **demo mode**: the 8 sample notes replay a recorded live run, pasted text runs the plain-code patterns only, and no Sully request is sent.

| Variable | What it does |
|---|---|
| `SULLY_ACCOUNT_ID`, `SULLY_API_KEY` | Your Sully API credentials from [dashboard.api.sully.ai](https://dashboard.api.sully.ai). Leave the key empty for demo mode. |
| `SULLY_API_BASE_URL` | `https://api.sully.ai` |
| `SESSION_SECRET` | Signs the session cookie. Use `openssl rand -hex 32`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created on first run. |

The word lists (eponyms, clinical words, titles, US states, insurance plan names, the restricted 3-digit ZIP areas and the made-up names and places) are in [`config/deid-rules.json`](config/deid-rules.json). They are written for this kit; have your privacy office review them.

## Logins

| Role | Default login | Can do |
|---|---|---|
| Admin | `admin@example.com` / `change-me` | Manage reviewer accounts, view every batch (read only) |
| Reviewer | `reviewer@example.com` / `change-me` | Add batches, de-identify them, edit, approve, download |

Change both passwords before anyone else can reach the app.

## Where things are

| Path | What it is |
|---|---|
| `lib/patterns.ts` | Step 2: plain-code patterns (contact details, SSN, IP, dates, ZIP, ages 90+, labelled IDs, letterhead facility names) that miss clinical numbers |
| `lib/extract.ts` | Step 3: the Text to JSON schema (identifiers with category and whose name), one request per note |
| `lib/spans.ts` | Step 4: every copy in every document, the guards (year alone unless it could show an age over 89, state, plan name, time of day, eponyms), name parts, overlaps, entities |
| `lib/dates.ts` | Date parsing and shifting in the original format (English and Spanish, with or without a time) |
| `lib/replace.ts` | Step 5: the key, tags, made-up stand-ins and the batch's date shift |
| `lib/checks.ts` | Step 6: the leak checks |
| `lib/review.ts` | Step 7: the M1 leak review prompt (tagged output only) and the validation of its suggestions |
| `lib/pipeline.ts` | The run: patterns, Text to JSON (cached), spans, outputs, checks, M1 review, save |
| `lib/samples.ts` | The sample notes and demo mode |
| `app/api/batches/[id]/edit` | Keep, add, accept, reject and mode edits; everything is rebuilt in plain code |
| `app/api/batches/[id]/export` | The de-identified text (approved only), the report (no patient text) and the key (contains PHI) |
| `components/batch/BatchView.tsx` | Review screen: checks, M1 suggestions, original next to output, approve and downloads |
| `test-data/notes/` | 8 synthetic notes: `.src.txt` with `{{CATEGORY:text}}` and `[[KEEP:text]]` markup, the built `.txt` and `.key.json`, and `.demo.json` recorded runs |
| `scripts/build_samples.py` | Turns the marked-up sources into the notes and their answer keys |
| `scripts/eval.py` | The live eval (needs keys and a running app) |
| `docs-sully/` | The Sully docs pages this app was built from |

## Eval

```bash
npm run dev                      # in one terminal, with your keys in .env.local
python3 scripts/eval.py          # all 8 notes; --only 01,05 for some; --reuse to re-run on cached Text to JSON results; --record-demo to save demo runs
```

Use `--base http://localhost:3001` if the app runs on another port. Results go to `eval/RESULTS.md`.
