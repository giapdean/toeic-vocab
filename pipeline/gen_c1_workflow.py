"""Generate ~400 curated TOEIC 900-990 C1 words, phrasal verbs, and business expressions (band B9)."""
import json, re
from pathlib import Path

ROOT = Path(r"C:\Users\HP\.gemini\antigravity\scratch\toeic-vocab\pipeline")
DATA, BATCH = ROOT / "data", ROOT / "batches"

SCHEMA = {"type": "object", "required": ["words"], "properties": {
    "words": {"type": "array", "items": {"type": "string"}}}}

CATEGORIES = [
    ("C1 formal verbs & nouns common in TOEIC Part 7 contracts, reports, and corporate announcements (120 items)", 120),
    ("C1 adjectives & adverbs common in TOEIC Part 5/6/7 (100 items)", 100),
    ("High-frequency TOEIC phrasal verbs (e.g. call off, phase out, step down, follow up, abide by, draw up, rule out, carry out) (100 items)", 100),
    ("TOEIC 900+ business idioms, prepositional phrases & formal expressions (e.g. in accordance with, on behalf of, in lieu of, subject to, with a view to) (100 items)", 100),
]


def slug(w):
    return re.sub(r"[^a-z0-9]+", "-", w.lower()).strip("-")


phase("Generate B9 C1/Phrasal list")
existing = set()
for fname in ("ngsl_list.json", "tsl_list.json", "bsl_list.json", "nawl_list.json"):
    for x in json.loads((DATA / fname).read_text("utf-8")):
        existing.add(x["word"].strip().lower())

groups = await parallel(
    CATEGORIES,
    lambda cat: agent(
        f"You are an expert TOEIC 900-990 curriculum designer.\n"
        f"List {cat[1]} distinct, high-value English items for: {cat[0]}.\n"
        "Use base/lemma form (lowercase, except proper acronyms). No duplicates. "
        "Avoid basic A1-B1 words like 'make', 'get', 'office', 'meeting'. "
        "Return via finish as {\"words\": [...]}.",
        schema=SCHEMA, role="Curate B9", model="flash",
    ),
)

c1 = []
seen = set()
for g in groups:
    for raw in g["words"]:
        w = raw.strip()
        wl = w.lower()
        if not w or len(w) <= 2 or wl in existing or wl in seen:
            continue
        seen.add(wl)
        wid = "c1-" + slug(w)
        c1.append({"id": wid, "word": w, "rank": len(c1) + 1, "band": "B9", "def_seed": ""})

(DATA / "c1_list.json").write_text(json.dumps(c1, ensure_ascii=False, indent=1), "utf-8")
for f in BATCH.glob("c1_*.json"):
    f.unlink()
size = 40
for b in range(0, len(c1), size):
    chunk = [{"id": t["id"], "word": t["word"], "def_seed": ""} for t in c1[b:b + size]]
    (BATCH / f"c1_{b // size:02d}.json").write_text(json.dumps(chunk, ensure_ascii=False), "utf-8")

log(f"Curated {len(c1)} B9 items into {((len(c1) - 1) // size) + 1} batches")
