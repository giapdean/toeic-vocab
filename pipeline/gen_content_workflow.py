import json, os, re
from pathlib import Path

ROOT = Path(r"C:\Users\HP\.gemini\antigravity\scratch\toeic-vocab\pipeline")
BATCH, OUT = ROOT / "batches", ROOT / "content"
OUT.mkdir(exist_ok=True)

TOPICS = ["Office", "Finance & Banking", "Personnel & HR", "Marketing & Sales", "Travel & Transportation",
          "Dining & Food", "Shopping & Retail", "Manufacturing & Logistics", "Technology",
          "Housing & Property", "Health & Fitness", "Entertainment & Events", "General Business", "Everyday Life"]

EX = {"type": "object", "required": ["en", "vi", "target"], "properties": {
    "en": {"type": "string"}, "vi": {"type": "string"}, "target": {"type": "string"}}}
ENTRY = {"type": "object",
         "required": ["id", "word", "pos", "ipa", "meaning_vi", "definition_en", "topic", "examples",
                      "collocations", "word_family", "image_query", "concreteness"],
         "properties": {
             "id": {"type": "string"}, "word": {"type": "string"},
             "pos": {"type": "string", "enum": ["noun", "verb", "adjective", "adverb", "preposition", "conjunction", "pronoun", "interjection", "phrase"]},
             "ipa": {"type": "string"}, "meaning_vi": {"type": "string"},
             "meaning_vi_extra": {"type": "string"}, "definition_en": {"type": "string"},
             "topic": {"type": "string", "enum": TOPICS},
             "examples": {"type": "array", "items": EX, "minItems": 2, "maxItems": 2},
             "collocations": {"type": "array", "items": {"type": "string"}},
             "word_family": {"type": "array", "items": {"type": "string"}},
             "image_query": {"type": "string"},
             "concreteness": {"type": "string", "enum": ["concrete", "abstract"]}}}
SCHEMA = {"type": "object", "required": ["entries"], "properties": {"entries": {"type": "array", "items": ENTRY}}}

POOL_SCHEMA = {"type": "object", "required": ["entries"], "properties": {"entries": {"type": "array", "items": {
    "type": "object", "required": ["word", "pos", "meaning_vi"], "properties": {
        "word": {"type": "string"}, "pos": {"type": "string"}, "meaning_vi": {"type": "string"}}}}}}

SPEC = f"""You are an expert TOEIC teacher and English–Vietnamese lexicographer.
Create learning content for EVERY word in the input list (same order, same id and word spelling, no extra words).
Field rules:
- pos: the part of speech most common in TOEIC for this word.
- ipa: General American IPA between slashes, with stress marks, e.g. /ˈɪnvɔɪs/.
- meaning_vi: the main Vietnamese meaning used in TOEIC/business context, SHORT (1–5 words, lowercase), natural Vietnamese, e.g. "hóa đơn". It is shown as a multiple-choice option, so it must be clear and unambiguous.
- meaning_vi_extra: optional other common meanings, short, separated by "; " (empty string if none).
- definition_en: simple learner-friendly English definition (max 15 words). The def_seed hint may contain typos; improve it.
- topic: one of {TOPICS}.
- examples: exactly 2 natural TOEIC-style sentences (office, business, travel, dining, shopping, etc.), 7–18 words each, different situations. Example 1 simple, example 2 a bit more business-like. Each sentence MUST contain the word (an inflected form is fine). "target" = the exact substring of "en" where the word appears (exact casing/inflection as in the sentence). "vi" = natural Vietnamese translation.
- collocations: 2–3 common TOEIC collocations containing the word.
- word_family: 0–3 related forms with POS in brackets, e.g. "invoice (v)", "invoicing (n)".
- image_query: 2–6 English words for searching a stock-photo site (Pexels) that clearly depicts the meaning. For abstract words describe a concrete, photographable scene that represents it (e.g. comply -> "workers wearing safety helmets factory"; postpone -> "calendar meeting rescheduled"). No text-only concepts.
- concreteness: "concrete" if the word itself can be photographed directly, else "abstract".
Accuracy matters more than creativity. Return via finish as {{"entries": [...]}}."""


def check(batch, entries):
    errs = []
    want = {b["id"]: b["word"] for b in batch}
    got = {e.get("id"): e for e in entries}
    for i, w in want.items():
        e = got.get(i)
        if not e:
            errs.append(f"missing id {i}"); continue
        if e["word"] != w:
            errs.append(f"{i}: word must be exactly '{w}'")
        if not e["meaning_vi"].strip():
            errs.append(f"{i}: empty meaning_vi")
        if not (e["ipa"].startswith("/") and e["ipa"].endswith("/")):
            errs.append(f"{i}: ipa must be between slashes")
        for k, ex in enumerate(e["examples"]):
            if not ex["target"] or ex["target"] not in ex["en"]:
                errs.append(f"{i}: example {k+1} target '{ex['target']}' is not an exact substring of the sentence")
    extra = set(got) - set(want)
    if extra:
        errs.append(f"unexpected ids: {sorted(extra)}")
    return errs


async def gen_tsl(path):
    out = OUT / path.name
    if out.exists():
        return f"{path.name}: skipped (exists)"
    batch = json.loads(path.read_text("utf-8"))
    a = agent(SPEC, role=f"Content {path.stem}", schema=SCHEMA, model="flash")
    res = await a(f"Input words (JSON):\n{json.dumps(batch, ensure_ascii=False)}", SCHEMA)
    entries = res["entries"]
    for attempt in range(2):
        errs = check(batch, entries)
        if not errs:
            break
        res = await a("Your output has problems. Fix them and return the COMPLETE corrected list of all entries:\n- "
                      + "\n- ".join(errs[:40]), SCHEMA)
        entries = res["entries"]
    errs = check(batch, entries)
    out.write_text(json.dumps(entries, ensure_ascii=False, indent=1), "utf-8")
    return f"{path.name}: {len(entries)} entries, {len(errs)} remaining issues"


async def gen_pool(path):
    out = OUT / path.name
    if out.exists():
        return f"{path.name}: skipped (exists)"
    words = json.loads(path.read_text("utf-8"))
    res = await agent(
        "You are an English–Vietnamese lexicographer building a vocabulary placement test.\n"
        "For each English word below, give its most common part of speech and its most common Vietnamese meaning "
        "(SHORT, 1–4 words, lowercase, unambiguous – it will be a multiple-choice option). "
        "SKIP function words (articles, pronouns, auxiliaries, prepositions, conjunctions, numbers), proper nouns, "
        "abbreviations and words whose meaning is too vague to translate in a few words. Keep the original spelling.\n"
        f"Words: {json.dumps(words)}\nReturn via finish as {{\"entries\": [...]}}.",
        schema=POOL_SCHEMA, role=f"Placement {path.stem}", model="flash")
    out.write_text(json.dumps(res["entries"], ensure_ascii=False, indent=1), "utf-8")
    return f"{path.name}: {len(res['entries'])} entries"


async def safe(fn, p):
    try:
        return await fn(p)
    except Exception as ex:  # keep other batches running; rerun the workflow to retry
        return f"{p.name}: FAILED {ex}"


phase("Generate content")
tsl_batches = sorted(BATCH.glob("tsl_*.json")) + sorted(BATCH.glob("bsl_*.json")) + sorted(BATCH.glob("nawl_*.json")) + sorted(BATCH.glob("c1_*.json"))
pool_batches = sorted(BATCH.glob("ngsl_pool_*.json"))
only = (args or {}).get("only") if isinstance(globals().get("args"), dict) else None
todo = [p for p in pool_batches + tsl_batches if not only or p.name in only]
results = await parallel(todo,
                         lambda p: safe(gen_pool if p.name.startswith("ngsl") else gen_tsl, p))
for r in results:
    log(r)
