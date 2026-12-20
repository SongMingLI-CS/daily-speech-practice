"""Three minutes in real time using a generated audio source. No real microphone."""

from fixtures import site
from playwright.sync_api import sync_playwright, expect
import subprocess, time, os

target = (site / "out/offline/index.html").as_uri()
with sync_playwright() as pw:
    browser = pw.chromium.launch(
        headless=True,
        args=[
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            "--disable-background-networking",
            "--disable-sync",
        ],
    )
    ctx = browser.new_context(
        viewport={"width": 1280, "height": 940},
        accept_downloads=True,
        locale="zh-CN",
        timezone_id="Asia/Shanghai",
    )
    ctx.route(
        "**/*",
        lambda r: (
            r.continue_()
            if r.request.url.startswith(("file:", "data:", "blob:"))
            else r.abort()
        ),
    )
    page = ctx.new_page()
    page.goto(target)

    def button(s):
        return page.get_by_role("button", name=s, exact=True)

    button("开始录音").click()
    expect(button("结束录音")).to_be_visible()
    t = time.monotonic()
    print("Real timer, Chromium artificial MediaStream started", flush=True)
    expect(button("播放录音")).to_be_visible(timeout=196000)
    elapsed = round(time.monotonic() - t, 2)
    with page.expect_download() as d:
        button("下载录音").click()
    raw = d.value.path().read_bytes()
    pcm = subprocess.run(
        [
            os.environ.get("PRACTICE_FFMPEG", "ffmpeg"),
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-xerror",
            "-threads",
            "1",
            "-protocol_whitelist",
            "pipe",
            "-f",
            "matroska",
            "-i",
            "pipe:0",
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "s16le",
            "pipe:1",
        ],
        input=raw,
        capture_output=True,
        check=True,
        timeout=25,
    ).stdout
    ms = len(pcm) / 32
    print(
        "Wall seconds",
        elapsed,
        "decoded milliseconds",
        ms,
        "bytes",
        len(raw),
        flush=True,
    )
    browser.close()
    assert 177000 <= ms <= 180000, (
        "actual maximum recording would be rejected by server"
    )
    print("PASS actual browser timer and decoded audio in range")
