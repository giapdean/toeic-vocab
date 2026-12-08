"""Assemble validated content, image manifest, and audio manifest into app/src/data/.

Outputs:
  ../app/src/data/words.json
  ../app/src/data/placement_pool.json
"""
import json
from pathlib import Path

ROOT = Path(__file__).parent
DATA = ROOT / "data"
CONTENT = ROOT / "content"
APP_DATA = ROOT.parent / "app" / "src" / "data"
APP_DATA.mkdir(parents=True, exist_ok=True)


def load_json(path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text("utf-8"))


def main():
    tsl_meta = {
        x["id"]: x
        for f in ("tsl_list.json", "bsl_list.json", "nawl_list.json", "c1_list.json")
        for x in load_json(DATA / f, [])
    }
    images_manifest = load_json(DATA / "images_manifest.json", {})
    audio_manifest = load_json(DATA / "audio_manifest.json", {})

    words = []
    seen = set()
    content_files = (
        sorted(CONTENT.glob("tsl_*.json"))
        + sorted(CONTENT.glob("bsl_*.json"))
        + sorted(CONTENT.glob("nawl_*.json"))
        + sorted(CONTENT.glob("c1_*.json"))
    )
    for p in content_files:
        for entry in load_json(p, []):
            wid = entry["id"]
            if wid in seen or wid not in tsl_meta:
                continue
            seen.add(wid)
            meta = tsl_meta[wid]
            entry["rank"] = meta["rank"]
            entry["band"] = meta["band"]
            entry["images"] = images_manifest.get(wid, [])
            entry["audio"] = audio_manifest.get(wid, {})
            words.append(entry)

    words.sort(key=lambda w: w["rank"])
    (APP_DATA / "words.json").write_text(json.dumps(words, ensure_ascii=False), "utf-8")

    pool = []
    for band in ("B1", "B2", "B3"):
        for item in load_json(CONTENT / f"ngsl_pool_{band}.json", []):
            if item.get("word") and item.get("meaning_vi"):
                pool.append({
                    "word": item["word"],
                    "pos": item.get("pos", "noun"),
                    "meaning_vi": item["meaning_vi"],
                    "band": band,
                })
    for w in words:
        pool.append({
            "id": w["id"],
            "word": w["word"],
            "pos": w["pos"],
            "meaning_vi": w["meaning_vi"],
            "band": w["band"],
        })

    (APP_DATA / "placement_pool.json").write_text(json.dumps(pool, ensure_ascii=False), "utf-8")
    with_img = sum(1 for w in words if w["images"])
    with_aud = sum(1 for w in words if w["audio"].get("word_f"))
    print(f"Assembled {len(words)}/{len(tsl_meta)} TSL words (images: {with_img}, audio: {with_aud}); placement pool: {len(pool)}")


if __name__ == "__main__":
    main()
