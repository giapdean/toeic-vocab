"""Generate American English MP3 audio files using Kokoro-82M.

Voices:
  af_heart (American female) and am_michael (American male)
Outputs in ../app/public/audio/:
  <id>_f.mp3, <id>_m.mp3, <id>_ex1.mp3, <id>_ex2.mp3
Writes checkpointed manifest to pipeline/data/audio_manifest.json.
"""
import argparse, json
from pathlib import Path
import numpy as np
import lameenc
from kokoro import KPipeline

ROOT = Path(__file__).parent
DATA = ROOT / "data"
CONTENT = ROOT / "content"
AUDIO_DIR = ROOT.parent / "app" / "public" / "audio"
MANIFEST = DATA / "audio_manifest.json"
AUDIO_DIR.mkdir(parents=True, exist_ok=True)


def encode_mp3(audio: np.ndarray) -> bytes:
    pcm = (np.clip(audio, -1.0, 1.0) * 32767).astype(np.int16).tobytes()
    enc = lameenc.Encoder()
    enc.set_bit_rate(64)
    enc.set_in_sample_rate(24000)
    enc.set_channels(1)
    enc.set_quality(2)
    return enc.encode(pcm) + enc.flush()


def synth(pipe: KPipeline, text: str, voice: str, out_path: Path):
    if out_path.exists() and out_path.stat().st_size > 200:
        return
    chunks = [a for _, _, a in pipe(text, voice=voice)]
    if not chunks:
        return
    audio = np.concatenate(chunks)
    out_path.write_bytes(encode_mp3(audio))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", type=int, default=0, help="Only generate first N words")
    args = ap.parse_args()

    manifest = json.loads(MANIFEST.read_text("utf-8")) if MANIFEST.exists() else {}
    entries = []
    for p in sorted(CONTENT.glob("tsl_*.json")) + sorted(CONTENT.glob("bsl_*.json")) + sorted(CONTENT.glob("nawl_*.json")) + sorted(CONTENT.glob("c1_*.json")):
        entries.extend(json.loads(p.read_text("utf-8")))
    if args.sample > 0:
        entries = entries[: args.sample]

    print(f"Loading Kokoro-82M for {len(entries)} words...")
    pipe = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")

    for i, e in enumerate(entries, 1):
        wid = e["id"]
        word = e["word"]
        exs = e.get("examples", [])
        f_name = f"{wid}_f.mp3"
        m_name = f"{wid}_m.mp3"
        ex1_name = f"{wid}_ex1.mp3"
        ex2_name = f"{wid}_ex2.mp3"

        synth(pipe, word, "af_heart", AUDIO_DIR / f_name)
        synth(pipe, word, "am_michael", AUDIO_DIR / m_name)
        if len(exs) >= 1:
            v1 = "af_heart" if i % 2 == 1 else "am_michael"
            synth(pipe, exs[0]["en"], v1, AUDIO_DIR / ex1_name)
        if len(exs) >= 2:
            v2 = "am_michael" if i % 2 == 1 else "af_heart"
            synth(pipe, exs[1]["en"], v2, AUDIO_DIR / ex2_name)

        manifest[wid] = {
            "word_f": f_name,
            "word_m": m_name,
            "ex1": ex1_name if len(exs) >= 1 else "",
            "ex2": ex2_name if len(exs) >= 2 else "",
        }
        if i % 20 == 0 or i == len(entries):
            MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False), "utf-8")
            print(f"[{i}/{len(entries)}] audio saved")

    print("Audio generation complete.")


if __name__ == "__main__":
    main()
