"""Prepare NAWL 1.2 (band B8) deduplicated against TSL and BSL.

Sources: raw/NAWL_12_stats.csv, raw/NAWL_12_with_en_definitions.csv
Outputs:
  data/nawl_list.json
  batches/nawl_XX.json (40 words per batch)
"""
import csv, json, re
from pathlib import Path

ROOT = Path(__file__).parent
RAW, DATA, BATCH = ROOT / "raw", ROOT / "data", ROOT / "batches"


def read_csv(path: Path):
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    return list(csv.DictReader(text.splitlines()))


def slug(w: str) -> str:
    s = w.lower().replace("é", "e").replace("è", "e")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def main():
    existing_words = set()
    existing_ids = set()
    for fname in ("tsl_list.json", "bsl_list.json"):
        for item in json.loads((DATA / fname).read_text("utf-8")):
            existing_words.add(item["word"].strip().lower())
            existing_ids.add(item["id"])

    defs = {}
    for r in read_csv(RAW / "NAWL_12_with_en_definitions.csv"):
        w = (r.get("Meanings") or "").strip().lower()
        d = (r.get("English Definition") or "").strip()
        if w and d:
            defs[w] = d

    nawl = []
    seen = set()
    for r in read_csv(RAW / "NAWL_12_stats.csv"):
        w = (r.get("Word") or "").strip()
        wl = w.lower()
        if not w or len(w) <= 1 or wl in existing_words or wl in seen:
            continue
        seen.add(wl)
        base = "nawl-" + slug(w)
        wid = base if base not in existing_ids else base + "-2"
        existing_ids.add(wid)
        nawl.append({
            "id": wid,
            "word": w,
            "rank": int(r["Rank"]),
            "band": "B8",
            "def_seed": defs.get(wl, ""),
        })

    nawl.sort(key=lambda x: x["rank"])
    (DATA / "nawl_list.json").write_text(json.dumps(nawl, ensure_ascii=False, indent=1), "utf-8")

    for f in BATCH.glob("nawl_*.json"):
        f.unlink()
    size = 40
    for b in range(0, len(nawl), size):
        chunk = [{"id": t["id"], "word": t["word"], "def_seed": t["def_seed"]} for t in nawl[b:b + size]]
        (BATCH / f"nawl_{b // size:02d}.json").write_text(json.dumps(chunk, ensure_ascii=False), "utf-8")

    print(f"NAWL kept {len(nawl)} new words; batches: {((len(nawl) - 1) // size) + 1}")


if __name__ == "__main__":
    main()
