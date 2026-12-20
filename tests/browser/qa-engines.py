"""Browser engine smoke tests. Microphone input is always a generated oscillator.
Use a loopback static page so that WebKit gets a secure context and a stable origin.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import time
from playwright.sync_api import sync_playwright, expect
from fixtures import root, site
import sys, traceback

html = (site / "out/offline/index.html").read_bytes()


class Site(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path not in ["/", "/records", "/settings"]:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(html)))
        self.end_headers()
        self.wfile.write(html)


server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
origin = f"http://127.0.0.1:{server.server_address[1]}"
Thread(target=server.serve_forever, daemon=True).start()


def check(engine):
    print("ENGINE", engine.name, flush=True)
    browser = engine.launch(headless=True)
    ctx = browser.new_context(
        viewport={"width": 375, "height": 730},
        locale="zh-CN",
        timezone_id="Asia/Shanghai",
        has_touch=True,
    )
    page = ctx.new_page()
    page.set_default_timeout(9000)
    issues = []
    page.on("pageerror", lambda err: issues.append(str(err)[:120]))

    def intercept(r):
        if r.request.url.startswith((origin + "/", "blob:", "data:")):
            r.continue_()
        else:
            r.abort()
            issues.append("unexpected request")

    ctx.route("**/*", intercept)
    # This never delegates to the native input function.
    ctx.add_init_script(
        script="""(()=>{
      window.capabilities=[typeof MediaRecorder,typeof AudioContext,typeof navigator.mediaDevices?.getUserMedia,typeof crypto.subtle];
      const media=navigator.mediaDevices||{};
      if(!navigator.mediaDevices)Object.defineProperty(navigator,"mediaDevices",{value:media});
      Object.defineProperty(media,"getUserMedia",{configurable:true,value:async()=>{
        const ctx=new AudioContext();window.toneContext=ctx;
        const dest=ctx.createMediaStreamDestination();
        const osc=ctx.createOscillator();osc.frequency.value=520;
        osc.connect(dest);osc.start();await ctx.resume();
        window.syntheticTrack=dest.stream.getTracks()[0];return dest.stream;
      }});
      window.isSynthetic=true;
    })()"""
    )

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def click(name):
        button(name).click()

    def snap(tag):
        page.screenshot(path=root / (engine.name + "-" + tag + ".png"))

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")

    try:
        page.goto(origin)
        expect(button("开始录音")).to_be_visible()
        assert page.evaluate("window.isSynthetic===true && window.isSecureContext")
        print("API", engine.name, page.evaluate("window.capabilities"), flush=True)
        fits()
        snap("home")
        click("English")
        expect(page.locator(".passage")).to_have_attribute("lang", "en")
        click("逐句练习")
        click("下一句")
        expect(page.locator(".steps")).to_contain_text("第 2")
        click("全文朗读")
        click("偏好设置")
        click("深色")
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        click("今日练习")
        print(
            "PASS",
            engine.name,
            "practice, language, drill, settings and layout",
            flush=True,
        )
        click("开始录音")
        if "undefined" in page.evaluate("window.capabilities.slice(0,3)"):
            expect(page.get_by_role("alert")).to_contain_text("此浏览器不支持录音")
            fits()
            snap("unsupported")
            click("练习记录")
            expect(page.locator(".empty")).to_be_visible()
            click("偏好设置")
            expect(button("恢复备份")).to_be_enabled()
            assert not issues, issues
            print(
                "SKIP",
                engine.name,
                browser.version,
                "no recording API, fallback message and navigation verified",
                flush=True,
            )
            return True
        expect(button("暂停录音")).to_be_visible()
        page.wait_for_timeout(1250)
        click("暂停录音")
        expect(button("继续录音")).to_be_visible()
        click("继续录音")
        page.wait_for_timeout(1100)
        click("结束录音")
        expect(button("确认打卡")).to_be_visible()
        assert page.evaluate("syntheticTrack.readyState==='ended'")
        page.evaluate("()=>toneContext.close()")
        local_source = page.evaluate(
            "()=>document.querySelector('audio').src.startsWith('blob:')"
        )
        assert local_source
        fits()
        snap("preview")
        click("确认打卡")
        click("查看记录")
        expect(page.locator(".record-row")).to_have_count(1)
        page.reload()
        click("练习记录")
        expect(page.locator(".record-row")).to_contain_text("已打卡")
        page.locator(".record-row").first.click()
        click("播放录音")
        deadline = time.monotonic() + 5
        while not page.locator("dialog audio").evaluate("e=>e.currentTime>0.1"):
            assert time.monotonic() < deadline, "Playback did not advance"
            page.wait_for_timeout(100)
        click("关闭")
        print(
            "PASS",
            engine.name,
            "synthetic recording, pause, resume, release, save, relaunch and playback",
            flush=True,
        )
        page.set_viewport_size({"width": 1024, "height": 768})
        fits()
        click("今日练习")
        expect(page.locator(".tally")).to_have_attribute(
            "aria-label", "已完成 1 篇，共 3 篇"
        )
        assert not issues, issues
        print("PASS", engine.name, browser.version, "completed", flush=True)
        return True
    except Exception as exc:
        print(
            "FAIL",
            engine.name,
            type(exc).__name__,
            str(exc)[:340],
            issues[:2],
            [
                (f.name, f.lineno)
                for f in traceback.extract_tb(exc.__traceback__)
                if f.filename.endswith("qa-engines.py")
            ],
            flush=True,
        )
        try:
            snap("error")
        except Exception:
            pass
        return False
    finally:
        browser.close()


try:
    with sync_playwright() as pw:
        results = []
        for key in sys.argv[1:] or ["webkit", "firefox"]:
            assert key in ["webkit", "firefox", "chromium"]
            try:
                results.append(check(getattr(pw, key)))
            except Exception as e:
                print("FAIL", key, type(e).__name__, str(e)[:280], flush=True)
                results.append(False)
        if not all(results):
            sys.exit(1)
finally:
    server.shutdown()
    server.server_close()
