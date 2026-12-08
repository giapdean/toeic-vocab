"""Prepare Business Service List (BSL 1.20) as band B7, deduplicated against TSL.

Source: raw/BSL_120_stats.csv
Outputs:
  data/bsl_list.json        [{id, word, rank, band: "B7", def_seed: ""}]
  batches/bsl_XX.json       40 words per batch for content generation
"""
import csv, json, re
from pathlib import Path

ROOT = Path(__file__).parent
RAW, DATA, BATCH = ROOT / "raw", ROOT / "data", ROOT / "batches"

EXCLUDE = {"mister", "o'clock", "etc", "e.g", "i.e", "vs"}


def slug(w: str) -> str:
    s = w.lower().replace("é", "e").replace("è", "e")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def main():
    tsl = json.loads((DATA / "tsl_list.json").read_text("utf-8"))
    tsl_words = {t["word"].strip().lower() for t in tsl}
    tsl_ids = {t["id"] for t in tsl}

    raw_bytes = (RAW / "BSL_120_stats.csv").read_bytes()
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = raw_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue

    bsl = []
    seen_words = set()
    seen_ids = set(tsl_ids)
    for r in csv.DictReader(text.splitlines()):
        w = (r.get("Word") or "").strip()
        wl = w.lower()
        if not w or len(w) <= 1 or wl in EXCLUDE or wl in tsl_words or wl in seen_words:
            continue
        seen_words.add(wl)
        base = "bsl-" + slug(w)
        wid = base if base not in seen_ids else base + "-2"
        seen_ids.add(wid)
        bsl.append({
            "id": wid,
            "word": w,
            "rank": int(r["BSL Rank"]),
            "band": "B7",
            "def_seed": "",
        })

    bsl.sort(key=lambda x: x["rank"])
    (DATA / "bsl_list.json").write_text(json.dumps(bsl, ensure_ascii=False, indent=1), "utf-8")

    for f in BATCH.glob("bsl_*.json"):
        f.unlink()
    size = 40
    for b in range(0, len(bsl), size):
        chunk = [{"id": t["id"], "word": t["word"], "def_seed": ""} for t in bsl[b:b + size]]
        (BATCH / f"bsl_{b // size:02d}.json").write_text(json.dumps(chunk, ensure_ascii=False), "utf-8")

    print(f"BSL kept {len(bsl)} new words (deduped against {len(tsl_words)} TSL words); batches: {((len(bsl) - 1) // size) + 1}")


if __name__ == "__main__":
    main()
