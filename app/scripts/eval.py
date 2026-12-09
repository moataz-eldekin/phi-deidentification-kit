"""Live eval: runs every sample note through the running app and scores it against its answer key
(test-data/notes/<slug>.key.json).

Start the app first (npm run dev) with your Sully keys in .env.local, then:
    python3 scripts/eval.py                   # all 8 notes
    python3 scripts/eval.py --only 01,05      # some of them (prefixes)
    python3 scripts/eval.py --reuse           # reuse the Text to JSON results already cached for the sample (pays only M1)
    python3 scripts/eval.py --record-demo     # also save <slug>.demo.json for demo mode

Per note it checks:
  identifiers   every identifier in the answer key is fully covered by a removal (before any M1 suggestion
                is accepted). A missed one is a leak. Leaks that the M1 leak review flagged are listed apart.
  keep          every clinical word in the answer key ("Parkinson", "5/5", "138/84") is still in the output
  extra         removals that match nothing in the answer key (over-removal, reported, not a failure)
  dates         in the realistic output every date that plain code could read moved by the batch's shift
  realistic     no identifier from the answer key appears in the realistic output
  app checks    the app's own leak checks pass (the M1 review answer check is not counted)
A note passes with 0 leaks, 0 clinical words removed, every date shifted right, nothing from the key in the
realistic output, and every app check passing.

Earlier batches of the same sample are deleted. It reports cost (Text to JSON $0.05 per request, M1 at $1.50 / $4.60 per 1M tokens) and time, and
writes eval/RESULTS.md. The same team wrote these notes and their answer keys, so this is a smoke test,
not validation.
"""
import argparse
import datetime as dt
import http.cookiejar
import json
import pathlib
import re
import sys
import time
import urllib.request

APP = pathlib.Path(__file__).resolve().parent.parent
NOTES = APP / "test-data" / "notes"
DATA = APP / "data" / "batches"
T2J_PRICE = 0.05
M1_IN, M1_OUT = 1.50 / 1e6, 4.60 / 1e6

ap = argparse.ArgumentParser()
ap.add_argument("--base", default="http://localhost:3000")
ap.add_argument("--only", default="")
ap.add_argument("--reuse", action="store_true")
ap.add_argument("--record-demo", action="store_true")
ap.add_argument("--email", default="reviewer@example.com")
ap.add_argument("--password", default="change-me")
args = ap.parse_args()

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(args.base + path, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with opener.open(req, timeout=300) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{method} {path}: HTTP {e.code} {e.read()[:300]!r}")


call("POST", "/api/auth/login", {"email": args.email, "password": args.password})
samples = json.loads((NOTES / "samples.json").read_text())
if args.only:
    samples = [s for s in samples if any(s["slug"].startswith(p) for p in args.only.split(","))]

MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]


def parse(s, spanish=False):
    """A few date formats, enough to check the shift. Returns a date or None."""
    s = re.sub(r",?\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AaPp]\.?[Mm]\.?)?$", "", s.strip())
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return dt.date(int(m[1]), int(m[2]), int(m[3]))
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", s)
    if m:
        a, b = int(m[1]), int(m[2])
        mo, d = (b, a) if spanish else (a, b)
        return dt.date(int(m[3]), mo, d)
    m = re.fullmatch(r"([A-Za-z]+)\.? (\d{1,2}),? (\d{4})", s)
    if m:
        i = next((k for k, n in enumerate(MONTHS) if n.startswith(m[1].lower()[:3])), None)
        return dt.date(int(m[3]), i + 1, int(m[2])) if i is not None else None
    m = re.fullmatch(r"(\d{1,2}) de ([a-z]+) de (\d{4})", s, re.I)
    if m and m[2].lower() in MONTHS_ES:
        return dt.date(int(m[3]), MONTHS_ES.index(m[2].lower()) + 1, int(m[1]))
    return None


rows, details = [], []
total_cost = 0.0
for s in samples:
    slug = s["slug"]
    key = json.loads((NOTES / f"{slug}.key.json").read_text())
    text = (NOTES / f"{slug}.txt").read_text()
    t0 = time.time()
    batch_id = call("POST", "/api/batches", {"sample": slug})["id"]
    if args.reuse:
        # Copy the cached Text to JSON results from the newest earlier batch of this sample.
        prior = sorted((p for p in DATA.glob("*.json") if p.stem != batch_id), key=lambda p: p.stat().st_mtime, reverse=True)
        for p in prior:
            b = json.loads(p.read_text())
            if b.get("sample") == slug and b.get("cache"):
                mine = DATA / f"{batch_id}.json"
                nb = json.loads(mine.read_text())
                nb["cache"] = b["cache"]
                mine.write_text(json.dumps(nb, indent=2))
                break
    # Earlier runs of this sample go, so the batch list shows one of each.
    for p in DATA.glob("*.json"):
        if p.stem != batch_id and json.loads(p.read_text()).get("sample") == slug:
            call("DELETE", f"/api/batches/{p.stem}")
    call("POST", f"/api/batches/{batch_id}/run", {})
    while True:
        b = call("GET", f"/api/batches/{batch_id}")["batch"]
        if b["run"]["status"] != "running":
            break
        time.sleep(1)
    secs = time.time() - t0
    if b["run"]["status"] != "done":
        rows.append((slug, "ERROR", b["run"].get("error")))
        print(slug, "ERROR", b["run"].get("error"))
        continue
    res = b["run"]["result"]
    spans = [x for x in res["spans"] if not x.get("kept")]

    def covered(a, z, spans=spans):
        need = [i for i in range(a, z) if text[i].isalnum()]
        return all(any(sp["start"] <= i < sp["end"] for sp in spans) for i in need)

    leaks = [g for g in key["identifiers"] if not covered(g["start"], g["end"])]
    m1_quotes = [sg for sg in res["suggestions"]]
    leaks_flagged = [g for g in leaks if any(sg["start"] is not None and sg["start"] < g["end"] and sg["end"] > g["start"] for sg in m1_quotes)]
    lost = [k for k in key["keep"] if any(sp["start"] < k["end"] and sp["end"] > k["start"] for sp in spans)]
    extra = [sp for sp in spans if not any(sp["start"] < g["end"] and sp["end"] > g["start"] for g in key["identifiers"])]

    # Realistic output: dates shifted by the batch's shift, no identifier from the key left.
    real = res["outputs"]["surrogates"][0]
    shift = res["key"]["dateShiftDays"]
    spanish = slug.startswith("05")
    by_id = {sp["id"]: sp for sp in res["spans"]}
    dates_ok, dates_bad, dates_tagged = 0, [], 0
    for mk in real["marks"]:
        sp = by_id.get(mk["span"])
        if not sp or sp["category"] != "date":
            continue
        before = parse(sp["text"], spanish)
        after_text = real["text"][mk["start"] : mk["end"]]
        after = parse(after_text, spanish)
        if after_text.startswith("["):
            dates_tagged += 1
        elif before and after:
            if (after - before).days == shift:
                dates_ok += 1
            else:
                dates_bad.append(f"{sp['text']} -> {after_text}")
    left = [g["text"] for g in key["identifiers"] if len(g["text"]) >= 4 and g["category"] != "zip" and re.search(rf"(?<!\w){re.escape(g['text'])}(?!\w)", real["text"])]

    checks = [c for c in res["checks"] if c["id"] != "review"]
    failing = [c["label"] for c in checks if not c["pass"]]

    usage_in = sum((c.get("usage") or {}).get("promptTokens", 0) for c in b["calls"] if "M1" in c["label"] and not c.get("demo"))
    usage_out = sum((c.get("usage") or {}).get("completionTokens", 0) for c in b["calls"] if "M1" in c["label"] and not c.get("demo"))
    t2j = sum(1 for c in b["calls"] if c["path"].endswith("text-to-json") and not c.get("demo"))
    cost = t2j * T2J_PRICE + usage_in * M1_IN + usage_out * M1_OUT
    total_cost += cost
    ok = not leaks and not lost and not dates_bad and not left and not failing
    n = len(key["identifiers"])
    rows.append((slug, ok, n, n - len(leaks), len(leaks_flagged), len(key["keep"]) - len(lost), len(key["keep"]), len(extra), dates_ok, dates_tagged, len(res["suggestions"]), t2j, cost, secs))
    details.append((slug, leaks, leaks_flagged, lost, extra, dates_bad, left, failing, res["suggestions"], res["dropped"]))
    print(f"{slug}: {'PASS' if ok else 'FAIL'}  identifiers {n - len(leaks)}/{n}  keep {len(key['keep']) - len(lost)}/{len(key['keep'])}  extra {len(extra)}  dates {dates_ok} shifted, {dates_tagged} tagged  M1 suggestions {len(res['suggestions'])}  ${cost:.3f}  {secs:.0f}s")
    for g in leaks:
        print(f"   LEAK {g['category']}: {g['text']!r}{'  (flagged by M1)' if g in leaks_flagged else ''}")
    for k in lost:
        print(f"   REMOVED CLINICAL WORD: {k['text']!r}")
    for e in extra:
        print(f"   extra: {e['category']} {e['text']!r} ({','.join(e['sources'])})")
    for d in dates_bad:
        print(f"   DATE SHIFT WRONG: {d}")
    for l in left:
        print(f"   IN REALISTIC OUTPUT: {l!r}")
    for f in failing:
        print(f"   APP CHECK: {f}")
    for sg in res["suggestions"]:
        print(f"   M1: {sg['quote']!r} ({sg['category']}): {sg['reason']}")

    if args.record_demo:
        stored = json.loads((DATA / f"{batch_id}.json").read_text())
        demo = {"chunks": stored.get("cache") or {}, "review": stored.get("review")}
        (NOTES / f"{slug}.demo.json").write_text(json.dumps(demo, indent=2, ensure_ascii=False) + "\n")

passed = sum(1 for r in rows if r[1] is True)
lines = [
    "# Eval results",
    "",
    f"Run {dt.datetime.now().strftime('%Y-%m-%d %H:%M')} against {args.base}. {passed} of {len(rows)} notes pass.",
    "",
    "| Note | Result | Identifiers removed | Leaks M1 flagged | Clinical words kept | Over-removed | Dates shifted / tagged | M1 suggestions | Text to JSON calls | Cost | Time |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
]
for r in rows:
    if r[1] == "ERROR":
        lines.append(f"| {r[0]} | error | | | | | | | | | |")
        continue
    slug, ok, n, got, flagged, kept, keepn, extra, dok, dtag, sugg, t2j, cost, secs = r
    lines.append(f"| {slug} | {'pass' if ok else 'FAIL'} | {got} of {n} | {flagged} | {kept} of {keepn} | {extra} | {dok} / {dtag} | {sugg} | {t2j} | ${cost:.3f} | {secs:.0f} s |")
lines += ["", f"Total cost ${total_cost:.3f}. A cached rerun (--reuse) pays only the M1 leak review.", ""]
for slug, leaks, flagged, lost, extra, dates_bad, left, failing, sugg, dropped in details:
    notes = []
    notes += [f"leak: {g['category']} `{g['text']}`" + (" (M1 flagged it)" if g in flagged else "") for g in leaks]
    notes += [f"clinical word removed: `{k['text']}`" for k in lost]
    notes += [f"over-removed: {e['category']} `{e['text']}`" for e in extra]
    notes += [f"date shift wrong: {d}" for d in dates_bad]
    notes += [f"left in realistic output: `{l}`" for l in left]
    notes += [f"app check failed: {f}" for f in failing]
    notes += [f"M1 suggested: `{x['quote']}` ({x['reason']})" for x in sugg]
    notes += [f"set aside: `{d['text']}` ({d['reason']})" for d in dropped]
    if notes:
        lines.append(f"**{slug}**")
        lines += [f"- {n}" for n in notes]
        lines.append("")
(APP / "eval").mkdir(exist_ok=True)
(APP / "eval" / "RESULTS.md").write_text("\n".join(lines))
print(f"\n{passed}/{len(rows)} pass. Total ${total_cost:.3f}. Wrote eval/RESULTS.md")
sys.exit(0 if passed == len(rows) else 1)
