"""Fetch up to 6 landscape stock photos per word from Pexels (with Openverse fallback).

Checkpoints every 10 words to pipeline/data/images_manifest.json so it can be stopped
and resumed safely. Respects rate limits (~2 req/s, exponential backoff on 429).
"""
import json, os, time
from pathlib import Path
import requests
from dotenv import load_dotenv

ROOT = Path(__file__).parent
load_dotenv(ROOT / ".env")
PEXELS_KEY = os.getenv("PEXELS_API_KEY", "").strip()
DATA = ROOT / "data"
CONTENT = ROOT / "content"
MANIFEST = DATA / "images_manifest.json"


def search_pexels(session: requests.Session, query: str) -> list[dict]:
    if not PEXELS_KEY:
        return []
    for attempt in range(4):
        try:
            r = session.get(
                "https://api.pexels.com/v1/search",
                headers={"Authorization": PEXELS_KEY},
                params={"query": query, "per_page": 6, "orientation": "landscape"},
                timeout=20,
            )
        except requests.RequestException as ex:
            print(f"Pexels request error ({ex}), retrying...")
            time.sleep(5 * (attempt + 1))
            continue
        if r.status_code == 429:
            wait = 60 * (attempt + 1)
            print(f"Pexels 429 rate limit, sleeping {wait}s...")
            time.sleep(wait)
            continue
        if r.status_code != 200:
            return []
        photos = r.json().get("photos", [])
        return [
            {
                "url": p["src"]["large"],
                "thumb": p["src"]["medium"],
                "credit": f"{p.get('photographer', 'Pexels')} / Pexels",
                "link": p.get("url", ""),
            }
            for p in photos
        ]
    return []


def search_openverse(session: requests.Session, query: str) -> list[dict]:
    try:
        r = session.get(
            "https://api.openverse.org/v1/images/",
            params={"q": query, "page_size": 6},
            timeout=15,
        )
        if r.status_code != 200:
            return []
        results = r.json().get("results", [])
        out = []
        for x in results:
            url = x.get("thumbnail") or x.get("url")
            if not url:
                continue
            creator = x.get("creator") or "Openverse"
            lic = (x.get("license") or "").upper()
            out.append({
                "url": url,
                "thumb": x.get("thumbnail") or url,
                "credit": f"{creator} / Openverse ({lic})".strip(),
                "link": x.get("foreign_landing_url") or x.get("url", ""),
            })
        return out
    except Exception:
        return []


def main():
    manifest = json.loads(MANIFEST.read_text("utf-8")) if MANIFEST.exists() else {}
    entries = []
    for p in sorted(CONTENT.glob("tsl_*.json")) + sorted(CONTENT.glob("bsl_*.json")) + sorted(CONTENT.glob("nawl_*.json")) + sorted(CONTENT.glob("c1_*.json")):
        entries.extend(json.loads(p.read_text("utf-8")))

    todo = [e for e in entries if e["id"] not in manifest or not manifest[e["id"]]]
    print(f"Total entries: {len(entries)}, already have images: {len(entries) - len(todo)}, todo: {len(todo)}")
    if not todo:
        return

    session = requests.Session()
    session.headers["User-Agent"] = "ToeicVocabPWA/1.0"
    done_now = 0
    for e in todo:
        wid = e["id"]
        q = e.get("image_query") or e["word"]
        imgs = search_pexels(session, q)
        if not imgs:
            imgs = search_pexels(session, e["word"])
        if not imgs:
            imgs = search_openverse(session, q)
        manifest[wid] = imgs
        done_now += 1
        if done_now % 10 == 0:
            MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False), "utf-8")
            print(f"[{done_now}/{len(todo)}] saved ({wid}: {len(imgs)} imgs)")
        time.sleep(0.55)  # ~1.8 req/s

    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False), "utf-8")
    print(f"Finished fetching images for {done_now} words.")


if __name__ == "__main__":
    main()
