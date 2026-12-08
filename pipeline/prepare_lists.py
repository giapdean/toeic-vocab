"""Step 0: build clean word lists + generation batches from the raw NGSL/TSL files.

Sources (CC BY-SA 4.0, Browne & Culligan, newgeneralservicelist.com):
  raw/TSL_12_stats.csv, raw/TSL_12_definitions.xlsx, raw/NGSL_12_stats.csv
Outputs:
  data/tsl_list.json            [{id, word, rank, band, def_seed}]
  data/ngsl_list.json           [{word, rank, band}]
  batches/tsl_XX.json           40 words per batch for content generation
  batches/ngsl_pool_XX.json     placement-test pool candidates for NGSL bands
"""
import csv, json, random, re
from pathlib import Path
import openpyxl

ROOT = Path(__file__).parent
RAW, DATA, BATCH = ROOT / "raw", ROOT / "data", ROOT / "batches"
DATA.mkdir(exist_ok=True); BATCH.mkdir(exist_ok=True)

# Test/meta words that are not useful to learn as TOEIC vocabulary
EXCLUDE = {"mister", "distractor", "o'clock", "paraphrase", "restatement", "reflexive",
           "inference", "infer", "taker", "comprehension", "generalization", "misidentify",
           "illogical", "unreal", "bye", "yen", "euro"}


def read_csv(path):
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = raw.decode(enc); break
        except UnicodeDecodeError:
            continue
    return list(csv.DictReader(text.splitlines()))


def slug(w):
    s = w.lower().replace("é", "e").replace("è", "e")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def main():
    defs = {}
    ws = openpyxl.load_workbook(RAW / "TSL_12_definitions.xlsx").active
    for row in ws.iter_rows(min_row=2, values_only=True):
        if row[0]:
            defs[str(row[0]).strip().lower()] = (row[1] or "").strip()

    tsl = []
    for r in read_csv(RAW / "TSL_12_stats.csv"):
        w = r["Word"].strip()
        if not w or w.lower() in EXCLUDE:
            continue
        tsl.append({"word": w, "rank": int(r["TSL Rank"])})
    tsl.sort(key=lambda x: x["rank"])
    n = len(tsl)
    seen = set()
    for i, t in enumerate(tsl):
        base = "tsl-" + slug(t["word"])
        t["id"] = base if base not in seen else base + "-2"  # e.g. resume vs résumé
        seen.add(t["id"])
        t["band"] = "B4" if i < n / 3 else ("B5" if i < 2 * n / 3 else "B6")
        t["def_seed"] = defs.get(t["word"].lower(), "")
    ids = [t["id"] for t in tsl]
    assert len(ids) == len(set(ids)), "duplicate ids"

    ngsl = []
    for r in read_csv(RAW / "NGSL_12_stats.csv"):
        w = r["Lemma"].strip()
        rank = int(r["SFI Rank"])
        band = "B1" if rank <= 1000 else ("B2" if rank <= 2000 else "B3")
        ngsl.append({"word": w, "rank": rank, "band": band})

    (DATA / "tsl_list.json").write_text(json.dumps(tsl, ensure_ascii=False, indent=1), "utf-8")
    (DATA / "ngsl_list.json").write_text(json.dumps(ngsl, ensure_ascii=False, indent=1), "utf-8")

    for f in BATCH.glob("*.json"):
        f.unlink()
    size = 40
    for b in range(0, n, size):
        chunk = [{"id": t["id"], "word": t["word"], "def_seed": t["def_seed"]} for t in tsl[b:b + size]]
        (BATCH / f"tsl_{b // size:02d}.json").write_text(json.dumps(chunk, ensure_ascii=False), "utf-8")

    # Placement pool candidates: 70 random words per NGSL band (skip top-300 function words)
    rng = random.Random(42)
    for band, lo, hi in (("B1", 300, 1000), ("B2", 1001, 2000), ("B3", 2001, 99999)):
        cands = [x["word"] for x in ngsl if lo <= x["rank"] <= hi]
        pick = rng.sample(cands, 70)
        (BATCH / f"ngsl_pool_{band}.json").write_text(json.dumps(pick), "utf-8")

    print(f"TSL kept {n} words (excluded {len(EXCLUDE)}); NGSL {len(ngsl)}; batches {((n - 1) // size) + 1}")
    print("bands:", {b: sum(1 for t in tsl if t["band"] == b) for b in ("B4", "B5", "B6")})
    print("missing def_seed:", sum(1 for t in tsl if not t["def_seed"]))
    print("sample non-ascii:", [t["word"] for t in tsl if not t["word"].isascii()])


if __name__ == "__main__":
    main()
