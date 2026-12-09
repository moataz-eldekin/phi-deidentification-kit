"""Turns test-data/notes/*.src.txt (identifiers marked {{CATEGORY:text}}, clinical words that must stay marked
[[KEEP:text]]) into the plain sample text (NN-slug.txt) and its answer key (NN-slug.key.json)."""
import json, pathlib, re
HERE = pathlib.Path(__file__).resolve().parent.parent / "test-data" / "notes"
TAG = re.compile(r"\{\{([A-Z_]+):(.+?)\}\}|\[\[KEEP:(.+?)\]\]", re.S)
for src in sorted(HERE.glob("*.src.txt")):
    raw = src.read_text()
    out, spans, keep, pos = [], [], [], 0
    for m in TAG.finditer(raw):
        out.append(raw[pos:m.start()])
        start = sum(len(x) for x in out)
        text = m.group(2) if m.group(1) else m.group(3)
        out.append(text)
        (spans if m.group(1) else keep).append({"start": start, "end": start + len(text), "text": text, **({"category": m.group(1).lower()} if m.group(1) else {})})
        pos = m.end()
    out.append(raw[pos:])
    text = "".join(out)
    for s in spans + keep:
        assert text[s["start"]:s["end"]] == s["text"], s
    stem = src.name[: -len(".src.txt")]
    (HERE / f"{stem}.txt").write_text(text)
    (HERE / f"{stem}.key.json").write_text(json.dumps({"identifiers": spans, "keep": keep}, indent=2) + "\n")
    print(f"{stem}: {len(spans)} identifiers, {len(keep)} keep words, {len(text)} chars")
