from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from http.server import HTTPServer, BaseHTTPRequestHandler
import json, threading, time, secrets, uuid, sys

from fixtures import root, local_server, audit_source

url = local_server()
email = str(uuid.uuid4()) + "@local.test"
password = "Aa0" + secrets.token_hex(12)
updated = "Local1" + secrets.token_hex(12)
provider_calls = 0
mode = "success"
errors = []
steps = []


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        global provider_calls
        if self.path != "/v1/audio/transcriptions":
            self.send_error(404)
            return
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        assert len(body) > 1000 and b"audio/webm" in body
        provider_calls += 1
        time.sleep(0.26)
        self.send_response(400 if mode == "reject" else 200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(
            json.dumps(
                {
                    "text": "山谷醒得很慢，第一缕阳光越过山脊时，薄雾还停在松树的枝头。",
                    "usage": {"total_tokens": 20},
                }
            ).encode()
        )


def passed(s):
    print("PASS", s, flush=True)
    steps.append(s)


def btn(label, scope=None):
    return (scope or page).get_by_role("button", name=label, exact=True)


def click(label, scope=None):
    btn(label, scope).click()


def fill(name, val):
    page.locator("input[name=" + name + "]").fill(val)


def snap(label):
    page.screenshot(path=root / ("online-" + label + ".png"), full_page=True)


def record(again=False):
    click("重录" if again else "开始录音")
    expect(btn("结束录音")).to_be_visible()
    page.wait_for_timeout(1850)
    click("结束录音")
    expect(btn("提交评分")).to_be_visible()


def submit():
    click("提交评分")
    expect(page.get_by_role("dialog")).to_contain_text("转写服务")
    click("确认提交")


def audit(label):
    source = audit_source()
    page.wait_for_timeout(380)
    page.evaluate("()=>{" + source + "}")
    data = page.evaluate(
        """async()=>{let x=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return x.violations.map(v=>[v.id,v.impact,v.nodes.map(n=>n.target).slice(0,8)])}"""
    )
    print("axe", label, data)
    if data:
        errors.append("axe " + label)


def log_in(value):
    fill("email", email)
    fill("password", value)
    click("登录")


def open_records():
    click("练习记录")
    expect(page.locator("h1")).to_have_text("练习记录")


def open_local_detail():
    page.locator(".record-row").first.click()
    expect(page.locator("dialog audio")).to_have_count(1)


server = HTTPServer(("127.0.0.1", 33672), Fake)
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as pw:
    browser = pw.chromium.launch(
        headless=True,
        args=[
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            "--disable-background-networking",
        ],
    )
    context = browser.new_context(
        viewport={"width": 1366, "height": 950},
        timezone_id="Asia/Shanghai",
        locale="zh-CN",
        accept_downloads=True,
    )
    page = context.new_page()
    page.set_default_timeout(12500)
    page.on("pageerror", lambda e: errors.append(str(e)[:110]))
    ctx_requests = []

    def guard(route):
        if route.request.url.startswith((url + "/", "blob:", "data:")):
            route.continue_()
        else:
            errors.append("unexpected external request")
            route.abort()

    context.route("**/*", guard)
    page.on(
        "response",
        lambda r: (
            ctx_requests.append((r.url.split("?")[0].replace(url, ""), r.status))
            if r.url.startswith(url + "/api/")
            else None
        ),
    )
    try:
        page.goto(url)
        expect(btn("开始录音")).to_be_visible()
        page.get_by_role("link", name="登录账号").click()
        expect(btn("登录")).to_be_visible()
        snap("login")
        audit("login")
        auth_path = url + "/api/auth/callback/credentials"
        fill("email", email)
        fill("password", password)
        for code, error, label in [
            (503, "ServiceUnavailable", "登录服务暂时无法访问"),
            (429, "RateLimited", "尝试次数较多"),
            (401, "CredentialsSignin", "邮箱或密码不正确"),
        ]:
            page.route(
                auth_path,
                lambda r: r.fulfill(
                    status=code, json={"url": url + "/login?error=" + error}
                ),
                times=1,
            )
            with page.expect_response(auth_path) as response:
                click("登录")
            assert response.value.status == code
            # Next.js also mounts a route announcer with role="alert".
            expect(page.locator("form").get_by_role("alert")).to_contain_text(label)
        passed("模拟登录服务不可用、限流与凭据错误，三者给出不同指引")
        page.get_by_role("link", name="注册新账号").click()
        fill("name", "测试练习者")
        fill("email", email)
        fill("password", password)
        click("注册并登录")
        expect(btn("测试练习者")).to_be_visible()
        expect(btn("开始录音")).to_be_enabled()
        passed("访客进入注册页、合成账号注册、自动登录到练习页")
        click("偏好设置")
        page.evaluate(
            """()=>{window.origPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(this.name==="preferences")throw new DOMException("quota","QuotaExceededError");return origPut.apply(this,args)}}"""
        )
        click("1 篇")
        expect(page.locator(".notice[role=alert]")).to_contain_text("账号偏好已保存")
        expect(btn("1 篇")).to_have_attribute("aria-pressed", "true")
        page.evaluate("()=>IDBObjectStore.prototype.put=origPut")
        click("3 篇")
        expect(btn("3 篇")).to_have_attribute("aria-pressed", "true")
        expect(page.locator(".notice[role=alert]")).to_have_count(0)
        passed("模拟账号保存成功后本机缓存已满，保留新版号并能继续编辑")
        stale = context.new_page()
        stale.goto(url + "/settings")
        expect(btn("3 篇", stale)).to_have_attribute("aria-pressed", "true")
        click("5 篇")
        expect(btn("5 篇")).to_have_attribute("aria-pressed", "true")
        click("1 篇", stale)
        expect(stale.locator(".notice[role=alert]")).to_contain_text("其他窗口更新")
        click("重试", stale)
        expect(btn("5 篇", stale)).to_have_attribute("aria-pressed", "true")
        stale.close()
        passed("旧窗口偏好被拒绝覆盖并可显式重读")
        expect(btn("5 篇")).to_have_attribute("aria-pressed", "true")
        page.reload()
        expect(btn("5 篇")).to_have_attribute("aria-pressed", "true")
        click("今日练习")
        expect(page.locator(".items .lesson-row")).to_have_count(5)
        click("English")
        expect(page.locator(".passage")).to_have_attribute("lang", "en")
        click("中文")
        expect(page.locator(".passage")).to_have_attribute("lang", "zh-CN")
        passed("账号偏好跨刷新持久化及中英文切换")
        record()
        click("存到本机")
        expect(btn("查看记录")).to_be_visible()
        assert provider_calls == 0
        open_records()
        open_local_detail()
        click("回到练习")
        expect(btn("提交评分")).to_be_visible()
        passed("本机保存后从历史重新进入、未授权无上传")
        context.set_offline(True)
        submit()
        expect(page.locator(".notice[role=alert]")).to_contain_text(
            "没有收到服务器确认"
        )
        assert provider_calls == 0
        context.set_offline(False)
        expect(btn("提交评分")).to_be_enabled()
        passed("评分前离线，录音保留且未触发服务费用")
        drop = [True]

        def lose_response(route):
            if route.request.method == "PATCH" and drop[0]:
                drop[0] = False
                response = route.fetch()
                assert response.status == 202
                route.abort("failed")
            else:
                route.continue_()

        page.route(url + "/api/uploads/audio", lose_response)
        submit()
        expect(page.locator(".notice[role=alert]")).to_contain_text(
            "没有收到服务器确认"
        )
        submit()
        expect(page.locator(".assessment")).to_contain_text("文字覆盖率", timeout=20000)
        expect(page.locator(".assessment")).to_contain_text("识别置信度 未提供")
        assert provider_calls == 1
        snap("assessment")
        audit("assessment")
        passed("模拟确认响应丢失，用户重试后只转写一次并显示文字高亮与缺测")
        click("播放云端有效录音")
        page.wait_for_timeout(550)
        assert page.locator(".assessment audio").evaluate("e=>e.currentTime>0")
        click("暂停云端有效录音")
        mode = "reject"
        status_reads = []

        def limit_initial_status(route):
            if route.request.method == "GET":
                status_reads.append(time.monotonic())
                if len(status_reads) == 1:
                    route.fulfill(
                        status=429,
                        headers={"Retry-After": "4"},
                        json={"code": "RATE_LIMITED", "message": "稍后再试"},
                    )
                    return
            route.continue_()

        page.route(url + "/api/assessments?*", limit_initial_status)
        record(True)
        submit()
        expect(btn("重试评分")).to_be_visible(timeout=20000)
        expect(page.locator(".assessment")).to_contain_text("上次有效反馈")
        assert len(status_reads) >= 2 and status_reads[1] - status_reads[0] >= 3.9
        page.unroute(url + "/api/assessments?*", limit_initial_status)
        passed("首次查询遇到 429 后遵守等待时间，保留已有成绩并自动恢复")
        snap("retained")
        mode = "success"
        click("重试评分")
        expect(page.locator(".assessment")).to_contain_text("本次反馈", timeout=20000)
        assert provider_calls == 3
        passed("云端回听、重练失败旧成绩保留、手动重试成功")
        mode = "reject"
        record(True)
        submit()
        expect(btn("重试评分")).to_be_visible(timeout=20000)
        open_records()
        click("云端")
        expect(page.locator(".task-row")).to_contain_text("上次成绩已保留")
        expect(page.locator(".record-row")).to_have_count(1)
        page.locator(".task-row").first.click()
        click("撤回这次提交")
        expect(page.get_by_role("dialog")).to_contain_text("本机副本")
        click("确认撤回")
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(page.locator(".task-row")).to_have_count(0)
        expect(page.locator(".record-row")).to_have_count(1)
        click("本机")
        expect(page.locator(".record-row").first).to_contain_text("草稿")
        open_local_detail()
        click("继续草稿")
        mode = "success"
        expect(btn("提交评分")).to_be_enabled()
        submit()
        expect(page.locator(".assessment")).to_contain_text("本次反馈", timeout=20000)
        expect(page.locator(".preview-head")).to_contain_text(
            "已完成评分", timeout=20000
        )
        assert provider_calls == 5
        passed("未完成列表撤回失败的重练、恢复本机草稿并再次提交")
        open_records()
        click("云端")
        expect(page.locator(".record-row")).to_have_count(1)
        with page.expect_response(
            lambda response: (
                "/api/progress/history?day=" in response.url and response.status == 200
            )
        ):
            page.locator(".month-grid button.done").first.click()
        expect(btn("清除日期筛选")).to_be_visible()
        expect(page.locator(".record-row")).to_have_count(1)
        click("清除日期筛选")
        expect(page.locator(".record-row")).to_have_count(1)
        passed("从云端日历直接筛选指定日期、恢复全部记录")
        expect(page.locator(".trend")).to_contain_text("再完成一天")
        snap("history")
        audit("history")
        page.locator(".record-row").first.click()
        expect(page.get_by_role("dialog")).to_contain_text("文字覆盖率")
        click("播放录音")
        page.wait_for_timeout(450)
        assert page.locator("dialog audio").evaluate("e=>e.currentTime>0")
        click("删除录音")
        click("确认删除")
        expect(page.locator(".record-row")).to_have_count(0)
        click("本机")
        expect(page.locator(".record-row")).to_have_count(3)
        expect(page.locator(".record-row .chip.draft")).to_have_count(2)
        expect(page.locator(".record-row").last).to_contain_text("已打卡")
        passed("删除云端历史后，一份本机打卡和两份可重交的草稿仍在")

        # Reserve a new result, then submit another lesson on the neighboring day.
        # Fourteen hours east and ten west always span a full calendar day.
        def set_zone(zone):
            click("偏好设置")
            select = page.get_by_role("combobox", name="打卡时区")
            with page.expect_response(
                lambda r: (
                    r.request.method == "PATCH" and r.url.endswith("/api/settings")
                )
            ) as changed:
                select.select_option(zone)
            assert changed.value.status == 200
            expect(select).to_have_value(zone)
            click("今日练习")
            expect(page.locator(".items .lesson-row")).to_have_count(5)

        def add_sample():
            if btn("重录").is_visible():
                record(True)
            else:
                record()
            submit()
            expect(page.locator(".assessment")).to_contain_text(
                "本次反馈", timeout=20000
            )

        set_zone("Pacific/Honolulu")
        page.locator(".items .lesson-row").nth(1).click()
        add_sample()
        set_zone("Pacific/Kiritimati")
        page.locator(".items .lesson-row").nth(2).click()
        add_sample()
        open_records()
        click("云端")
        expect(page.locator(".record-row")).to_have_count(2)
        expect(page.locator(".trend")).to_contain_text("最近 2 个有评分")
        page.locator(".trend summary").click()
        expect(page.locator(".trend details b")).to_have_count(2)
        expect(page.locator(".trend svg")).to_have_attribute("role", "img")
        snap("trend")
        audit("trend")
        passed("相隔整日的时区切换后，两次新练习分别归档，双日趋势可展开读取数值")
        page.set_viewport_size({"width": 360, "height": 780})
        click("偏好设置")
        click("修改昵称")
        fill("name", "晨间练习")
        click("保存")
        expect(btn("晨间练习")).to_be_visible()
        click("修改密码")
        fill("currentPassword", password)
        fill("newPassword", updated)
        click("保存")
        expect(btn("登录")).to_be_visible()
        log_in(password)
        expect(page.locator(".notice[role=alert]")).to_contain_text("邮箱或密码不正确")
        log_in(updated)
        expect(btn("晨间练习")).to_be_visible()
        open_records()
        expect(page.locator(".record-row")).to_have_count(5)
        passed("窄屏昵称、改密退出、新密码登录与本机账号数据隔离")
        click("偏好设置")
        click("删除账号")
        fill("email", email)
        click("确认删除账号")
        expect(btn("登录")).to_be_visible()
        page.get_by_role("link", name="返回本机练习").click()
        open_records()
        expect(page.locator(".record-row")).to_have_count(0)
        passed("近期重认证删除账号并返回访客，无账号记录残留在访客视图")
        assert not errors
        print("ACCOUNT COMPLETE", len(steps), "provider", provider_calls)
    except Exception as error:
        import traceback

        print(
            "FAIL",
            len(steps) + 1,
            type(error).__name__,
            [
                (Path(t.filename).name, t.lineno)
                for t in traceback.extract_tb(error.__traceback__)
                if t.filename.endswith("qa-account.py")
            ],
        )
        print("api", ctx_requests[-10:])
        print("errors", errors[:3])
        if not page.locator("input[type=password]").count():
            snap("bug")
        sys.exit(1)
    finally:
        browser.close()
        server.shutdown()
        server.server_close()
