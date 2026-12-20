"""Real service worker with a disposable Chromium profile under a subdirectory.
All content is served by this process, with a synthetic browser microphone.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from fixtures import root, site
import json, time, sys, traceback, hashlib, re

folder = site / "out/pwa"
mime = {
    "html": "text/html",
    "js": "text/javascript",
    "css": "text/css",
    "webmanifest": "application/manifest+json",
    "png": "image/png",
}
assets = {
    name: (folder / name).read_bytes()
    for name in [
        "index.html",
        "worker.js",
        "studio.js",
        "studio.css",
        "icon-192.png",
        "icon-512.png",
        "manifest.webmanifest",
        "apple-touch-icon.png",
    ]
}
assert b"__PRACTICE" not in assets["worker.js"]
manifest = json.loads(assets["manifest.webmanifest"])
assert (
    manifest["scope"] == manifest["start_url"] == "./"
    and manifest["display"] == "standalone"
)
prefix = "/local-tests/reader/"
requests = []
network = True
broken = False


class Site(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        global requests
        p = urlsplit(self.path).path
        requests.append((p, "Cookie" in self.headers))
        if not network:
            self.send_error(503)
            return
        if not p.startswith(prefix):
            self.send_error(404)
            return
        name = p[len(prefix) :] or "index.html"
        if name not in assets or (broken and name == "studio.css"):
            self.send_error(404)
            return
        data = assets[name]
        self.send_response(200)
        self.send_header("Content-Type", mime[name.split(".")[-1]])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (ConnectionAbortedError, BrokenPipeError, ConnectionResetError):
            if not broken:
                raise


server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
origin = f"http://127.0.0.1:{server.server_address[1]}"
url = origin + prefix
Thread(target=server.serve_forever, daemon=True).start()
errors = []


def make_page(ctx):
    page = ctx.new_page()
    page.on("pageerror", lambda exc: errors.append(str(exc)[:150]))
    page.set_default_timeout(12000)
    return page


def button(label):
    return page.get_by_role("button", name=label, exact=True)


def click(label):
    button(label).click()


def caches():
    return page.evaluate("""async()=>{const result={};for (const key of await window.caches.keys()){
      const cache=await window.caches.open(key);result[key]=(await cache.keys()).map(r=>r.url);}return result;}""")


def wait_for(fn, seconds=12):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if fn():
            return
        page.wait_for_timeout(140)
    raise AssertionError("timeout")


try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True,
            args=[
                "--use-fake-device-for-media-stream",
                "--use-fake-ui-for-media-stream",
                "--disable-background-networking",
            ],
        )
        ctx = browser.new_context(
            viewport={"width": 393, "height": 852},
            locale="zh-CN",
            is_mobile=True,
            has_touch=True,
        )
        page = make_page(ctx)
        ctx.on(
            "requestfailed",
            lambda r: (
                print("failed", r.url, r.failure, flush=True)
                if r.is_navigation_request()
                else None
            ),
        )
        ctx.on(
            "response",
            lambda r: (
                print(
                    "document", r.status, r.url, "sw", r.from_service_worker, flush=True
                )
                if r.request.is_navigation_request()
                else None
            ),
        )
        page.goto(url)
        expect(button("开始录音")).to_be_enabled()
        page.evaluate("""()=>{window.consent=0;
          Object.defineProperty(navigator.storage,"persisted",{value:async()=>false});
          Object.defineProperty(navigator.storage,"persist",{value:async()=>++window.consent>1});
        }""")
        click("偏好设置")
        expect(button("申请保留本站数据")).to_be_enabled()
        assert page.evaluate("window.consent===0")
        click("申请保留本站数据")
        expect(page.get_by_text("浏览器暂未同意", exact=False)).to_be_visible()
        click("申请保留本站数据")
        expect(page.get_by_text("已获浏览器持久存储许可", exact=False)).to_be_visible()
        print("PASS opt-in only storage persistence, simulated denial and grant")
        assert page.url == url + "#settings"
        expect(page.locator("html")).to_have_attribute(
            "data-offline-state", "ready", timeout=20000
        )
        wait_for(lambda: page.evaluate("!!navigator.serviceWorker.controller"))
        expect(page.get_by_text("离线资源已就绪", exact=False)).to_be_visible()
        page.get_by_text("离线资源已就绪", exact=False).scroll_into_view_if_needed()
        page.reload()
        expect(page.get_by_text("离线资源已就绪", exact=False)).to_be_visible()
        page.get_by_text("离线资源已就绪", exact=False).scroll_into_view_if_needed()
        page.screenshot(path=root / "pwa-install.png")
        state = caches()
        assert len(state) == 1
        assert set(next(iter(state.values()))) == {
            url + k for k in assets if k != "worker.js"
        }
        assert not any(cookie for _, cookie in requests)
        print(
            "PASS manifest, scoped worker, seven static resources and subdirectory navigation"
        )
        # Disallow network fallback even if a browser supplies a different
        # online status to its service worker.
        ctx.set_offline(True)
        network = False
        page.reload()
        expect(button("深色")).to_be_visible()
        click("深色")
        click("今日练习")
        click("开始录音")
        expect(button("结束录音")).to_be_visible()
        page.wait_for_timeout(1850)
        click("结束录音")
        expect(button("确认打卡")).to_be_visible()
        click("确认打卡")
        click("查看记录")
        expect(page.locator(".record-row")).to_have_count(1)
        page.close()
        page = make_page(ctx)
        page.goto(url + "#records")
        expect(page.locator(".record-row")).to_contain_text("已打卡")
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        page.locator(".record-row").first.click()
        click("播放录音")
        wait_for(lambda: page.locator("dialog audio").evaluate("e=>e.currentTime>0.12"))
        page.screenshot(path=root / "pwa-replay.png")
        click("关闭")
        assert state == caches()
        print(
            "PASS offline cold reopen, recording, theme, saved check-in and playback without adding audio to Cache Storage"
        )
        network = True
        ctx.set_offline(False)
        # A failed deployment of one static file must leave the existing worker intact.
        base_worker = assets["worker.js"]
        assets["worker.js"] = base_worker.replace(
            b"daily-practice-static:", b"daily-practice-static:fixture:"
        )
        broken = True
        await_install = """async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update();}"""
        offset = len(requests)
        page.evaluate(await_install)
        wait_for(lambda: any(p.endswith("studio.css") for p, _ in requests[offset:]))
        wait_for(
            lambda: page.evaluate(
                "async()=>!(await navigator.serviceWorker.getRegistration()).installing"
            )
        )
        assert page.evaluate(
            "async()=>!(await navigator.serviceWorker.getRegistration()).waiting"
        )
        caches_now = caches()
        assert all(caches_now[k] == v for k, v in state.items())
        broken = False
        # A static host may return a login page with 200 instead of JavaScript.
        # This must not become the next working version.
        js = assets["studio.js"]
        assets["studio.js"] = assets["index.html"]
        assets["worker.js"] = base_worker.replace(
            b"daily-practice-static:", b"daily-practice-static:fixture2:"
        )
        offset = len(requests)
        page.evaluate(await_install)
        wait_for(lambda: any(p.endswith("studio.js") for p, _ in requests[offset:]))
        wait_for(
            lambda: page.evaluate(
                "async()=>!(await navigator.serviceWorker.getRegistration()).installing"
            )
        )
        assert page.evaluate(
            "async()=>!(await navigator.serviceWorker.getRegistration()).waiting"
        )
        assert caches() == state
        assets["studio.js"] = js
        print("PASS wrong-version script with HTTP 200 cannot replace a working cache")
        assets["worker.js"] = base_worker
        network = False
        ctx.set_offline(True)
        page.reload()
        expect(page.locator(".record-row")).to_contain_text("已打卡")
        assert not errors, errors
        print(
            "PASS incomplete worker update leaves the working offline version and its recordings available"
        )
        # A real, internally matching update must wait for the old reader to
        # close. It must never interrupt an in-progress recording.
        network = True
        ctx.set_offline(False)
        click("今日练习")
        click("开始录音")
        expect(button("结束录音")).to_be_enabled()
        before = assets["studio.js"]
        after = before + b"\n;window.fixtureVersion=2;"
        digest = lambda src: hashlib.sha256(src).hexdigest().encode("ascii")
        assets["studio.js"] = after
        worker = base_worker.replace(digest(before), digest(after))
        version = re.search(rb'"([a-f0-9]{24})"', worker)
        assert version is not None
        assets["worker.js"] = worker.replace(version.group(1), b"abc123" * 4)
        page.evaluate(await_install)
        wait_for(
            lambda: page.evaluate(
                "async()=>!!(await navigator.serviceWorker.getRegistration()).waiting"
            )
        )
        assert page.evaluate("window.fixtureVersion===undefined")
        assert len(caches()) == 2
        page.wait_for_timeout(1500)
        expect(button("结束录音")).to_be_enabled()
        click("结束录音")
        expect(button("确认打卡")).to_be_enabled()
        click("偏好设置")
        expect(page.get_by_text("有新版本。", exact=False)).to_be_visible()
        page.close()
        page = make_page(ctx)
        page.goto(url + "#records")
        wait_for(
            lambda: page.evaluate(
                "async()=>!(await navigator.serviceWorker.getRegistration()).waiting"
            )
        )
        wait_for(lambda: len(caches()) == 1)
        network = False
        ctx.set_offline(True)
        page.reload()
        expect(page.locator(".record-row")).to_have_count(2)
        expect(page.locator(".record-row").first).to_contain_text("草稿")
        assert page.evaluate("window.fixtureVersion===2")
        assert list(caches()) != list(state)
        assert not errors, errors
        print(
            "PASS a complete update waits for recording and last tab closure, preserving draft and check-in on offline restart"
        )
        ctx.close()
        browser.close()
except Exception as exc:
    print(
        "FAIL",
        type(exc).__name__,
        str(exc)[:450],
        [
            (frame.name, frame.lineno)
            for frame in traceback.extract_tb(exc.__traceback__)
            if frame.filename.endswith("qa-pwa.py")
        ],
        errors[:3],
    )
    sys.exit(1)
finally:
    server.shutdown()
    server.server_close()
