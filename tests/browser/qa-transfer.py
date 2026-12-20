"""Rehearse a .speechpack handoff with synthetic audio and fresh browser profiles."""

import os
import sys
import traceback
import warnings
from argparse import ArgumentParser
from contextlib import contextmanager
from getpass import GetPassWarning, getpass
from secrets import token_hex

from fixtures import root, site
from playwright.sync_api import expect, sync_playwright

ENTRY = (site / "out/offline/index.html").as_uri()
MAX_SIZE = 20 * 1024 * 1024


class FixtureError(Exception):
    """A failure whose diagnostic does not include test or browser data."""


def require(ok, stage):
    if not ok:
        raise FixtureError(stage)


def read_pack(path):
    require(path.is_file() and not path.is_symlink(), "missing local fixture")
    require(56 <= path.stat().st_size <= MAX_SIZE, "invalid archive size")
    data = path.read_bytes()
    require(data.startswith(b"DSPBK001"), "invalid archive header")
    return data


@contextmanager
def offline(browser):
    context = browser.new_context(
        accept_downloads=True,
        locale="zh-CN",
        timezone_id="Asia/Shanghai",
        viewport={"width": 1280, "height": 940},
        service_workers="block",
    )
    blocked = []

    def local_only(route):
        if route.request.url.startswith(("file:", "data:", "blob:")):
            route.continue_()
        else:
            blocked.append(True)
            route.abort()

    try:
        context.route("**/*", local_only)
        page = context.new_page()
        page.on("pageerror", lambda _: blocked.append(True))
        page.set_default_timeout(20000)
        page.goto(ENTRY)
        expect(button(page, "开始录音")).to_be_visible()
        yield page
        require(not blocked, "unexpected page error or external request")
    finally:
        context.close()


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def download(page, name):
    with page.expect_download() as event:
        button(page, name).click()
    return event.value.path().read_bytes()


def export_pack(page, phrase):
    button(page, "备份录音").click()
    page.get_by_label("备份口令", exact=True).fill(phrase)
    page.get_by_label("再次输入口令", exact=True).fill(phrase)
    button(page, "生成加密备份").click()
    data = download(page, "保存备份文件")
    require(data.startswith(b"DSPBK001") and len(data) <= MAX_SIZE, "bad export")
    return data


def prepare(browser, phrase):
    with offline(browser) as page:
        button(page, "English").click()
        button(page, "开始录音").click()
        expect(button(page, "结束录音")).to_be_visible()
        page.wait_for_timeout(4000)
        button(page, "结束录音").click()
        expect(button(page, "播放录音")).to_be_visible()
        audio = download(page, "下载录音")
        require(audio.startswith(bytes.fromhex("1a45dfa3")), "expected WebM")
        button(page, "确认打卡").click()
        button(page, "偏好设置").click()
        data = export_pack(page, phrase)
        require(audio[:128] not in data, "unexpected clear audio")
        return data, audio


def merge(page, data, phrase, new, known):
    button(page, "恢复备份").click()
    page.locator("input[type=file]").set_input_files(
        {
            "name": "qa.speechpack",
            "mimeType": "application/octet-stream",
            "buffer": data,
        }
    )
    page.get_by_label("备份口令", exact=True).fill(phrase)
    button(page, "校验备份").click()
    expect(page.locator("dialog .summary b")).to_have_text(
        f"可新增 {new} 份，已有 {known} 份"
    )
    button(page, "确认合并").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(
        page.get_by_text(f"已恢复 {new} 份录音，跳过 {known} 份已有记录。")
    ).to_be_visible()


def recordings(page, count):
    page.reload()
    button(page, "练习记录").click()
    rows = page.locator(".record-row")
    expect(rows).to_have_count(count)
    for row in rows.all():
        row.click()
        button(page, "播放录音").click()
        page.wait_for_function(
            "()=>document.querySelector('dialog audio')?.currentTime > .15"
        )
        audio = download(page, "下载录音")
        require(len(audio) > 16, "empty recording")
        yield audio
        button(page, "关闭").click()


def verify(browser, original, first, returned, second, count, reference=None):
    if reference is None:
        with offline(browser) as source:
            button(source, "偏好设置").click()
            merge(source, original, first, 1, 0)
            (reference,) = recordings(source, 1)
    with offline(browser) as page:
        button(page, "偏好设置").click()
        merge(page, returned, second, count, 0)
        merge(page, original, first, 0, 1)
        merge(page, returned, second, 0, count)
        hits = sum(audio == reference for audio in recordings(page, count))
        require(hits == 1, "original recording did not survive exactly once")
    print(
        f"PASS restored {count}, replay added 0 + 0, all played, source byte match x1"
    )


def launch(pw, edge=False):
    return pw.chromium.launch(
        headless=True,
        channel="msedge" if edge else None,
        args=[
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--disable-background-networking",
            "--disable-sync",
            "--no-first-run",
        ],
    )


def phrase(label):
    require(sys.stdin.isatty(), "use a terminal for disposable test input")
    with warnings.catch_warnings():
        warnings.simplefilter("error", GetPassWarning)
        value = getpass(label)
    require(10 <= len(value.strip()) and len(value) <= 128, "invalid test input")
    return value


def run():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("loop", "prepare", "verify"))
    parser.add_argument("--edge", action="store_true", help="Use Edge as the receiver")
    parser.add_argument(
        "--count", type=int, default=1, help="Expected returned recordings"
    )
    args = parser.parse_args()
    if args.mode != "loop" and not os.environ.get("PRACTICE_QA_OUTPUT"):
        parser.error("Set PRACTICE_QA_OUTPUT to a dedicated test folder")
    if not 1 <= args.count <= 50 or (args.mode != "verify" and args.count != 1):
        parser.error("--count must be 1 to 50 and applies to verify only")
    if args.mode == "prepare" and args.edge:
        parser.error("--edge selects the receiver only")
    outgoing, incoming = root / "to-device.speechpack", root / "from-device.speechpack"
    with sync_playwright() as pw:
        if args.mode == "prepare":
            require(
                not outgoing.exists() and not incoming.exists(), "use a fresh QA folder"
            )
            first = phrase("New disposable fixture passphrase: ")
            require(first == phrase("Repeat test input: "), "test inputs differ")
            with launch(pw) as browser:
                original, _ = prepare(browser, first)
            with outgoing.open("xb") as dest:
                dest.write(original)
            print("PASS wrote synthetic to-device.speechpack")
            return
        if args.mode == "verify":
            original, returned = read_pack(outgoing), read_pack(incoming)
            require(original != returned, "the returned file is the original export")
            first = phrase("Outgoing fixture passphrase: ")
            second = phrase("Returned fixture passphrase: ")
            with launch(pw, args.edge) as browser:
                verify(browser, original, first, returned, second, args.count)
            return
        first, second = token_hex(12), token_hex(12)
        with launch(pw) as sender:
            original, audio = prepare(sender, first)
        with launch(pw, args.edge) as browser:
            with offline(browser) as receiver:
                button(receiver, "偏好设置").click()
                merge(receiver, original, first, 1, 0)
                returned = export_pack(receiver, second)
            verify(browser, original, first, returned, second, 1, audio)
        print("PASS browser loop only, native chooser not exercised")


if __name__ == "__main__":
    try:
        run()
    except Exception as exc:  # noqa: BLE001 -- report only safe diagnostics below
        # Keep test input, archive content and potential browser traces out of CI logs.
        frames = traceback.extract_tb(exc.__traceback__)
        stage = str(exc) if isinstance(exc, FixtureError) else type(exc).__name__
        print("FAIL", stage, [f.lineno for f in frames if f.filename == __file__])
        sys.exit(1)
