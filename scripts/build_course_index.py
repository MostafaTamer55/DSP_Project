"""Build the AI tutor's searchable index of lecture and section slides.

For every page of the course PDFs this script:
  1. renders a WebP image to public/course-index/pages/<id>.webp
  2. extracts the page text
  3. (with a Gemini key) transcribes pages that are mostly images, so they become searchable
  4. (with a Gemini key) computes a multilingual embedding so Arabic questions find English slides

Everything is written to public/course-index/index.json. Steps 3 and 4 are cached in that file,
so re-running only processes new or changed pages.

Usage (from Frontend_Project/):
    pip install pymupdf pillow
    python scripts/build_course_index.py --src ../Course_Materials_For_Gemini

The Gemini key is read from GEMINI_API_KEY, or VITE_GEMINI_API_KEY in .env.local.
Pass --no-ai to only render images and extract text.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "course-index"
PAGES_DIR = OUT_DIR / "pages"
INDEX_FILE = OUT_DIR / "index.json"

# File name -> (kind, number, title). Lec_02 is byte-identical to Sec_02, so it is indexed once.
SOURCES = {
    "Lec_01_Intro_Discrete_Signals.pdf": ("lecture", 1, "Introduction to Discrete-Time Signals & Systems"),
    "Lec_03_Convolution_Sum.pdf": ("lecture", 3, "Convolution Sum & Discrete-Time System Analysis"),
    "Lec_04_Difference_Equations.pdf": ("lecture", 4, "Linear Time-Invariant Systems & Difference Equations"),
    "Lec_05_Frequency_Response_DTFT.pdf": ("lecture", 5, "Frequency Response & DTFT"),
    "Lec_06_Z_Transform_and_ROC.pdf": ("lecture", 6, "The Z-Transform & ROC"),
    "Lec_07_Discrete_Fourier_Transform_DFT.pdf": ("lecture", 7, "Discrete Fourier Transform (DFT)"),
    "Lec_08_FFT_Algorithms_Filter_Structures.pdf": ("lecture", 8, "FFT Algorithms & Filter Structures"),
    "Sec_01_Signals_and_Systems_Problems.pdf": ("section", 1, "Discrete-Time Signals & Systems Problems"),
    "Sec_02_Signals_Operations_Properties.pdf": ("section", 2, "Signal Operations & System Properties (also used as Lecture 02)"),
    "Sec_03_Linear_Convolution_Analysis.pdf": ("section", 3, "Linear Convolution Analysis"),
    "Sec_04_Difference_Equations_Response.pdf": ("section", 4, "Difference Equations & System Response"),
    "Sec_05_Z_Transform_and_Inverse_Z.pdf": ("section", 5, "The Z-Transform & Inverse Z-Transform"),
    "Sec_06_DFT_Computation_Properties.pdf": ("section", 6, "DFT Computation & Properties"),
    "Sec_07_Filter_Structures_DFT_Recitations.pdf": ("section", 7, "Filter Structures & DFT Recitations"),
    "Sec_08_FFT_Algorithms_Computations.pdf": ("section", 8, "FFT Algorithms & Computations"),
}

IMAGE_WIDTH = 960
WEBP_QUALITY = 50
MAX_TEXT_CHARS = 1500
SPARSE_TEXT_CHARS = 120  # pages with less text than this get an AI transcription

CAPTION_MODELS = ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-flash-latest"]
EMBED_MODEL = "gemini-embedding-001"
EMBED_DIMS = 256
API = "https://generativelanguage.googleapis.com/v1beta"

CAPTION_PROMPT = (
    "This is one page of a university Digital Signal Processing lecture or recitation (it may be "
    "handwritten). Transcribe its content as plain text in English: headings, definitions, "
    "equations (write math in LaTeX), problem statements and solution steps. If it contains a "
    "figure or plot, describe it in one sentence. Maximum 180 words. Output only the transcription."
)


def page_id(kind: str, num: int, page: int) -> str:
    return f"{'lec' if kind == 'lecture' else 'sec'}{num:02d}-p{page:02d}"


def clean_text(text: str) -> str:
    text = re.sub(r"[ \t ]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text)
    return text.strip()[:MAX_TEXT_CHARS]


def load_api_key() -> str:
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    env_file = ROOT / ".env.local"
    if not key and env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("VITE_GEMINI_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
    return key


def gemini_post(path: str, body: dict, key: str, retries: int = 4) -> dict:
    data = json.dumps(body).encode("utf-8")
    delay = 2.0
    for attempt in range(retries):
        req = urllib.request.Request(
            f"{API}/{path}",
            data=data,
            headers={"Content-Type": "application/json", "x-goog-api-key": key},
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as res:
                return json.loads(res.read())
        except urllib.error.HTTPError as err:
            if err.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(delay)
                delay *= 2
                continue
            raise RuntimeError(f"HTTP {err.code}: {err.read()[:300]!r}") from err
    raise RuntimeError("unreachable")


def caption_page(image_bytes: bytes, key: str) -> str:
    body = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"inline_data": {"mime_type": "image/webp", "data": base64.b64encode(image_bytes).decode()}},
                    {"text": CAPTION_PROMPT},
                ],
            }
        ],
        "generationConfig": {"temperature": 0.1},
    }
    last = None
    for model in CAPTION_MODELS:
        try:
            res = gemini_post(f"models/{model}:generateContent", body, key)
            parts = res.get("candidates", [{}])[0].get("content", {}).get("parts", [])
            return clean_text("".join(p.get("text", "") for p in parts))
        except RuntimeError as err:
            last = err
    raise RuntimeError(f"caption failed: {last}")


def quantize(vec: list[float]) -> str:
    """L2-normalise and store as base64 int8 (values scaled by 127)."""
    norm = sum(v * v for v in vec) ** 0.5 or 1.0
    q = bytes((max(-127, min(127, round(v / norm * 127))) & 0xFF) for v in vec)
    return base64.b64encode(q).decode()


def embed_texts(texts: list[str], key: str) -> list[str]:
    out: list[str] = []
    for i in range(0, len(texts), 100):
        batch = texts[i : i + 100]
        body = {
            "requests": [
                {
                    "model": f"models/{EMBED_MODEL}",
                    "content": {"parts": [{"text": t}]},
                    "taskType": "RETRIEVAL_DOCUMENT",
                    "outputDimensionality": EMBED_DIMS,
                }
                for t in batch
            ]
        }
        res = gemini_post(f"models/{EMBED_MODEL}:batchEmbedContents", body, key)
        out.extend(quantize(e["values"]) for e in res["embeddings"])
        print(f"  embedded {min(i + 100, len(texts))}/{len(texts)}")
    return out


def search_text(p: dict) -> str:
    label = f"{'Lecture' if p['kind'] == 'lecture' else 'Section'} {p['num']:02d} - {p['title']} - page {p['page']}"
    return "\n".join(x for x in (label, p.get("text", ""), p.get("caption", "")) if x)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--src", default=str(ROOT.parent / "Course_Materials_For_Gemini"))
    ap.add_argument("--no-ai", action="store_true", help="skip transcription and embeddings")
    args = ap.parse_args()

    src = Path(args.src)
    PAGES_DIR.mkdir(parents=True, exist_ok=True)
    old = {}
    if INDEX_FILE.exists():
        old = {p["id"]: p for p in json.loads(INDEX_FILE.read_text(encoding="utf-8"))["pages"]}

    pages: list[dict] = []
    for name, (kind, num, title) in SOURCES.items():
        path = src / name
        if not path.exists():
            print(f"! missing {path}", file=sys.stderr)
            continue
        doc = pymupdf.open(path)
        print(f"{name}: {len(doc)} pages")
        for i, pg in enumerate(doc, start=1):
            pid = page_id(kind, num, i)
            zoom = IMAGE_WIDTH / pg.rect.width
            pix = pg.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom))
            img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            buf = io.BytesIO()
            img.save(buf, "WEBP", quality=WEBP_QUALITY, method=6)
            image_bytes = buf.getvalue()
            (PAGES_DIR / f"{pid}.webp").write_bytes(image_bytes)

            text = clean_text(pg.get_text())
            digest = hashlib.sha1(image_bytes).hexdigest()[:12]
            entry = {"id": pid, "kind": kind, "num": num, "page": i, "title": title, "text": text, "hash": digest}
            prev = old.get(pid)
            if prev and prev.get("hash") == digest:
                for k in ("caption", "emb"):
                    if k in prev:
                        entry[k] = prev[k]
            entry["_img"] = image_bytes
            pages.append(entry)

    key = "" if args.no_ai else load_api_key()
    if not args.no_ai and not key:
        print("! no Gemini key found: skipping transcription and embeddings", file=sys.stderr)

    if key:
        sparse = [p for p in pages if len(p["text"]) < SPARSE_TEXT_CHARS and "caption" not in p]
        print(f"transcribing {len(sparse)} image-heavy pages...")
        for n, p in enumerate(sparse, start=1):
            try:
                p["caption"] = caption_page(p["_img"], key)
                p.pop("emb", None)  # text changed, re-embed
            except RuntimeError as err:
                print(f"  ! {p['id']}: {err}", file=sys.stderr)
            if n % 10 == 0:
                print(f"  {n}/{len(sparse)}")
                write_index(pages)  # checkpoint
            time.sleep(4.5)  # stay under free-tier rate limits

        todo = [p for p in pages if "emb" not in p]
        if todo:
            print(f"embedding {len(todo)} pages...")
            for p, e in zip(todo, embed_texts([search_text(p) for p in todo], key)):
                p["emb"] = e

    write_index(pages)
    size = sum(f.stat().st_size for f in PAGES_DIR.glob("*.webp"))
    print(f"done: {len(pages)} pages, images {size / 1e6:.1f} MB, index {INDEX_FILE.stat().st_size / 1e3:.0f} KB")
    return 0


def write_index(pages: list[dict]) -> None:
    clean = [{k: v for k, v in p.items() if not k.startswith("_")} for p in pages]
    has_emb = all("emb" in p for p in clean)
    data = {
        "version": 1,
        "embedding": {"model": EMBED_MODEL, "dims": EMBED_DIMS} if has_emb else None,
        "pages": clean,
    }
    INDEX_FILE.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
