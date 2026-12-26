"""Download YouTube/YouTube Music audio into git-ignored scratch storage as WAV."""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

DEFAULT_OUT_DIR = Path("scratch/cinematic_audio")


def resolve_ytdlp_cmd() -> list[str]:
    """Use system yt-dlp if available, otherwise fall back to uvx yt-dlp."""
    if shutil.which("yt-dlp"):
        return ["yt-dlp"]
    if shutil.which("uvx"):
        return ["uvx", "yt-dlp"]
    raise SystemExit("Neither 'yt-dlp' nor 'uvx' was found on PATH.")


def fetch_audio(url: str, slug: str, out_dir: Path, force: bool = False) -> Path:
    """Download audio track as WAV and return its path."""
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"{slug}.wav"
    if target.exists() and not force:
        print(f"Using cached audio: {target}")
        return target

    template = str(out_dir / f"{slug}.%(ext)s")
    cmd = [
        *resolve_ytdlp_cmd(),
        "--no-playlist",
        "--extract-audio",
        "--audio-format",
        "wav",
        "--audio-quality",
        "0",
        "-o",
        template,
        url,
    ]
    result = subprocess.run(cmd, check=False)
    if result.returncode != 0:
        raise SystemExit(f"yt-dlp failed with exit code {result.returncode}.")
    if not target.exists():
        raise SystemExit(f"Expected output file was not created: {target}")
    return target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", help="YouTube or YouTube Music URL")
    parser.add_argument("--slug", required=True, help="Output base filename (no extension)")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR, help="Output directory")
    parser.add_argument("--force", action="store_true", help="Re-download even if cached")
    args = parser.parse_args(argv)

    path = fetch_audio(args.url, args.slug, args.out_dir, force=args.force)
    print(f"Ready: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
