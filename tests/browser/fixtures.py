"""Fixtures for disposable browser profiles and strictly local QA."""

import os
from pathlib import Path
from tempfile import mkdtemp
from urllib.parse import urlsplit

site = Path(__file__).resolve().parents[2]
root = (
    Path(os.environ["PRACTICE_QA_OUTPUT"]).resolve()
    if os.environ.get("PRACTICE_QA_OUTPUT")
    else Path(mkdtemp(prefix="daily-speech-"))
)
if root == site or site in root.parents:
    raise RuntimeError("Choose a QA output folder outside the product tree.")
root.mkdir(parents=True, exist_ok=True)


def audit_source():
    return Path(os.environ["PRACTICE_AXE_JS"]).read_text(encoding="utf8")


def local_server():
    url = os.environ.get("NEXTAUTH_URL", "")
    parsed = urlsplit(url)
    if (
        parsed.hostname != "127.0.0.1"
        or url != "http://127.0.0.1:33671"
        or os.environ.get("PRACTICE_TEST_DISPOSABLE") != "1"
        or os.environ.get("OPENAI_TRANSCRIPTION_BASE_URL")
        != "http://127.0.0.1:33672/v1"
    ):
        raise RuntimeError("Use only the dedicated disposable test stack.")
    return url
