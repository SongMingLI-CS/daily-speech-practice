from playwright.sync_api import sync_playwright, expect
import json, sys, traceback, secrets, re
from fixtures import root, site, audit_source

target = (site / "out/offline/index.html").as_uri()
results = []


def log(name, ok=True):
    results.append(dict(case=name, passed=ok))
    print("PASS" if ok else "FAIL", name, flush=True)


def btn(name, pg=None):
    return (pg or page).get_by_role("button", name=name, exact=True)


def click(name, pg=None):
    btn(name, pg).click()


def snap(n, full=False):
    page.screenshot(path=root / (n + ".png"), full_page=full)


def check_layout(tag):
    page.wait_for_timeout(80)
    metrics = page.evaluate(
        """()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,blocked:[...document.querySelectorAll('button')].filter(b=>{const r=b.getBoundingClientRect();if(r.width<1 || r.top<1 || r.bottom>(document.querySelector('.mobile-nav')?.getBoundingClientRect().height?document.querySelector('.mobile-nav').getBoundingClientRect().top:innerHeight) || b.disabled)return false;const e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !e||!b.contains(e)}).map(b=>b.innerText||b.title)})"""
    )
    print("layout", tag, metrics)
    assert metrics["width"] <= metrics["viewport"] + 1
    if metrics["blocked"]:
        errors.append((tag, metrics["blocked"]))


def open_page(w, h, name="main", url=target):
    global page
    ctx = browser.new_context(
        viewport={"width": w, "height": h},
        timezone_id="Asia/Shanghai",
        locale="zh-CN",
        accept_downloads=True,
    )
    page = ctx.new_page()
    page.set_default_timeout(4800)
    page.on("pageerror", lambda err: errors.append(str(err)[:230]))
    page.on(
        "console",
        lambda msg: print("console", msg.text[:180]) if msg.type == "error" else None,
    )
    ctx.route(
        "**/*",
        lambda r: (
            r.continue_()
            if r.request.url.startswith(("file:", "blob:", "data:"))
            else r.abort()
        ),
    )
    page.goto(url)
    expect(btn("开始录音")).to_be_visible()
    check_layout(name)
    return ctx


def record(pause=False, part=False):
    click("录制单句" if part else "开始录音")
    expect(btn("结束录音")).to_be_visible()
    page.wait_for_timeout(850)
    if pause:
        click("暂停录音")
        expect(btn("继续录音")).to_be_visible()
        frozen = page.locator(".timer").inner_text()
        page.wait_for_timeout(390)
        assert frozen == page.locator(".timer").inner_text()
        click("继续录音")
    page.wait_for_timeout(950)
    click("结束录音")
    expect(btn("播放录音")).to_be_visible()


def audit(name):
    try:
        source = audit_source()
        page.wait_for_timeout(300)
        page.evaluate("()=>{" + source + "}")
        data = page.evaluate(
            """async()=>{let x=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return x.violations.map(v=>[v.id,v.impact,v.nodes.map(n=>n.target).slice(0,8)])}"""
        )
        print("axe", name, data)
        if data:
            errors.append(("axe", name, data))
    except Exception as e:
        raise AssertionError("axe failed") from e


errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        args=[
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            "--disable-background-networking",
        ],
    )
    try:
        desktop = open_page(1440, 950, "desktop")
        snap("desk")
        audit("desk")
        click("调整字号")
        click("放大字号")
        page.wait_for_timeout(250)
        assert page.locator(".scale-2").count() == 1
        click("调整字号")
        click("专注朗读")
        expect(btn("退出专注")).to_be_visible()
        click("退出专注")
        log("字号/专注模式")
        click("逐句练习")
        click("下一句")
        expect(page.locator(".steps")).to_contain_text("第 2")
        click("全文朗读")
        click("English")
        expect(page.locator(".passage")).to_have_attribute("lang", "en")
        click("中文")
        expect(page.locator(".passage")).to_have_attribute("lang", "zh-CN")
        log("全文/逐句切换和双语切换")
        record(True)
        log("模拟麦克风录音、暂停、恢复与停止")
        snap("review", True)
        page.reload()
        expect(btn("播放录音")).to_be_visible()
        click("播放录音")
        page.wait_for_timeout(500)
        assert page.locator("audio").first.evaluate("e=>!e.paused&&e.currentTime>0.1")
        click("暂停录音")
        click("切换回听倍速")
        assert page.locator("audio").first.evaluate("e=>e.playbackRate") == 1.25
        with page.expect_download() as dl:
            click("下载录音")
        dl.value.save_as(root / "fake.webm")
        assert (root / "fake.webm").stat().st_size > 1000
        log("重开恢复草稿、实际播放、回听变速、导出音频")
        click("确认打卡")
        expect(btn("查看记录")).to_be_visible()
        expect(page.locator(".tally")).to_have_attribute(
            "aria-label", "已完成 1 篇，共 3 篇"
        )
        click("重录")
        page.wait_for_timeout(1450)
        click("结束录音")
        expect(btn("删除草稿")).to_be_visible()
        click("删除草稿")
        click("确认删除")
        expect(btn("开始录音")).to_be_visible()
        expect(page.locator(".tally")).to_have_attribute(
            "aria-label", "已完成 1 篇，共 3 篇"
        )
        log("删除重录草稿后，首次有效打卡仍可见")
        click("逐句练习")
        record(part=True)
        click("保存单句")
        expect(btn("查看记录")).to_be_visible()
        click("查看记录")
        expect(page.locator(".record-row")).to_have_count(2)
        assert all(
            re.search(r"\d{4}\.\d{2}\.\d{2} · \d{2}:\d{2}", line)
            for line in page.locator(".record-row small").all_inner_texts()
        )
        audit("records")
        snap("records", True)
        click("单句")
        expect(page.locator(".record-row")).to_have_count(1)
        click("全文")
        expect(page.locator(".record-row")).to_have_count(1)
        page.locator(".record-row").first.click()
        click("播放录音")
        page.wait_for_timeout(350)
        assert page.locator("dialog audio").evaluate("e=>e.currentTime>0")
        click("关闭")
        log("整篇与单句互不覆盖，列表筛选与回听")
        click("偏好设置")
        click("5 篇")
        page.wait_for_timeout(180)
        click("深色")
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        audit("settings-dark")
        snap("settings-dark", True)
        page.reload()
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")
        click("今日练习")
        expect(page.locator(".items .lesson-row")).to_have_count(5)
        snap("night", True)
        log("偏好、目标篇数、夜间模式持久化")
        click("练习记录")
        page.locator(".record-row").first.click()
        click("删除录音")
        click("确认删除")
        expect(page.locator(".record-row")).to_have_count(1)
        click("偏好设置")
        click("清除本机数据")
        click("确认清除")
        page.wait_for_timeout(380)
        click("练习记录")
        expect(page.locator(".record-row")).to_have_count(0)
        log("单条删除与确认清空本机数据")
        desktop.close()
        transfer = open_page(390, 760, "backup")
        record()
        click("确认打卡")
        click("下一篇")
        click("逐句练习")
        record(part=True)
        click("偏好设置")
        click("备份录音")
        password = secrets.token_hex(12)
        page.get_by_label("备份口令", exact=True).fill(password)
        page.get_by_label("再次输入口令", exact=True).fill(password)
        click("生成加密备份")
        expect(btn("保存备份文件")).to_be_enabled()
        snap("backup-ready")
        with page.expect_download() as download:
            click("保存备份文件")
        assert download.value.suggested_filename.endswith(".speechpack")
        pack = download.value.path().read_bytes()
        assert pack.startswith(b"DSPBK001") and len(pack) > 1000
        transfer.close()
        dest = open_page(1110, 830, "restore")
        click("偏好设置")
        click("恢复备份")
        page.locator("input[type=file]").set_input_files(
            {
                "name": "synthetic.speechpack",
                "mimeType": "application/octet-stream",
                "buffer": pack,
            }
        )
        page.get_by_label("备份口令", exact=True).fill(secrets.token_hex(12))
        click("校验备份")
        expect(page.get_by_role("alert")).to_contain_text("口令不正确")
        page.get_by_label("备份口令", exact=True).fill(password)
        click("校验备份")
        expect(page.locator("dialog")).to_contain_text("可新增 2 份")
        snap("backup-preview")
        page.evaluate(
            """()=>{window.origAdd=IDBObjectStore.prototype.add;window.i=0;IDBObjectStore.prototype.add=function(...args){if(this.name==="audio" && ++window.i===2)throw new DOMException("quota","QuotaExceededError");return origAdd.apply(this,args)}}"""
        )
        click("确认合并")
        expect(page.get_by_role("alert")).to_contain_text("未能保存")
        page.evaluate("()=>IDBObjectStore.prototype.add=origAdd")
        click("取消")
        click("练习记录")
        expect(page.locator(".record-row")).to_have_count(0)
        click("偏好设置")
        for n in [2, 0]:
            click("恢复备份")
            page.locator("input[type=file]").set_input_files(
                {
                    "name": "synthetic.speechpack",
                    "mimeType": "application/octet-stream",
                    "buffer": pack,
                }
            )
            page.get_by_label("备份口令", exact=True).fill(password)
            click("校验备份")
            expect(page.locator("dialog")).to_contain_text(f"可新增 {n} 份")
            click("确认合并")
            expect(page.get_by_text(f"已恢复 {n} 份录音", exact=False)).to_be_visible()
        click("练习记录")
        expect(page.locator(".record-row")).to_have_count(2)
        expect(page.locator(".month-grid .done")).to_have_count(1)
        expect(page.locator(".record-row").first).to_contain_text("草稿")
        page.locator(".record-row").first.click()
        click("播放录音")
        page.wait_for_timeout(440)
        assert page.locator("dialog audio").evaluate("e=>e.currentTime>0")
        log(
            "独立浏览器环境间加密备份、错误口令、导入中断整体回滚、重复合并、保留打卡与单句草稿并可回听"
        )
        dest.close()
        fallback = open_page(375, 667, "legacy-sheet")
        page.evaluate("HTMLDialogElement.prototype.showModal=undefined")
        page.locator(".mobile-plan button").click()
        expect(page.get_by_role("dialog")).to_be_visible()
        expect(btn("关闭")).to_be_focused()
        page.keyboard.press("Shift+Tab")
        expect(page.locator("dialog .lesson-row").last).to_be_focused()
        page.keyboard.press("Tab")
        expect(btn("关闭")).to_be_focused()
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        click("偏好设置")
        click("恢复备份")
        expect(btn("选择备份文件")).to_be_in_viewport()
        click("取消")
        expect(page.get_by_role("dialog")).to_have_count(0)
        log("无原生对话框时仍可选篇、恢复备份、循环聚焦和退出")
        fallback.close()
        mobile = open_page(390, 844, "mobile")
        snap("mobile")
        audit("mobile")
        page.locator(".mobile-plan button").click()
        page.locator("dialog .lesson-row").nth(1).click()
        expect(page.locator(".mobile-plan")).to_contain_text("第 2")
        record(True)
        check_layout("mobile-preview")
        assert (
            btn("确认打卡").bounding_box()["y"]
            + btn("确认打卡").bounding_box()["height"]
            <= page.locator(".mobile-nav").bounding_box()["y"] + 1
        )
        snap("mobile-review", True)
        click("确认打卡")
        click("下一篇")
        click("偏好设置")
        click("深色")
        page.wait_for_timeout(200)
        check_layout("settings390")
        snap("settings390", True)
        click("练习记录")
        snap("records390", True)
        log("手机端选篇、录音、确认、下一篇、设置和记录")
        for width, height in [
            (320, 680),
            (360, 720),
            (393, 852),
            (412, 915),
            (640, 360),
            (768, 1024),
            (940, 800),
            (1024, 768),
            (1280, 720),
            (1920, 1080),
        ]:
            page.set_viewport_size({"width": width, "height": height})
            for nav in ["偏好设置", "练习记录", "今日练习"]:
                click(nav)
                check_layout(str(width) + nav)
            if width in [320, 768, 1280]:
                snap("responsive" + str(width), True)
        log("10 种屏幕宽度 3 个页面均无水平溢出")
        mobile.close()
        denied = open_page(390, 844, "deny")
        page.evaluate(
            """()=>{navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'))}"""
        )
        click("开始录音")
        expect(page.get_by_role("alert")).to_contain_text("麦克风权限未开启")
        page.evaluate(
            """()=>{navigator.mediaDevices.getUserMedia=()=>new Promise(r=>window.deliver=r)}"""
        )
        click("开始录音")
        click("取消授权等待")
        page.evaluate(
            """()=>window.deliver({getTracks:()=>[{stop:()=>window.didStop=true}]})"""
        )
        page.wait_for_timeout(120)
        assert page.evaluate("window.didStop===true")
        expect(btn("开始录音")).to_be_visible()
        log("拒绝授权有提示、主动取消后迟到音轨已释放")
        denied.close()
        small = open_page(320, 581, "small")
        page.evaluate(
            """()=>{navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'))}"""
        )
        click("开始录音")
        alert = page.get_by_role("alert")
        expect(alert).to_be_in_viewport(ratio=0.95)
        assert (
            alert.bounding_box()["y"] + alert.bounding_box()["height"]
            < page.locator(".mobile-nav").bounding_box()["y"] + 1
        )
        log("320px 窄屏中拒绝权限可直接看到恢复提示")
        small.close()
        short_screen = open_page(320, 616, "drill")
        click("逐句练习")
        page.wait_for_timeout(220)

        def check_sentence():
            line = page.locator(".drill .prose").bounding_box()
            assert (
                line["y"] >= 0
                and line["y"] + line["height"]
                <= page.locator(".record-area").bounding_box()["y"] + 1
            )

        check_sentence()
        snap("small-drill")
        click("下一句")
        page.wait_for_timeout(150)
        check_sentence()
        click("录制单句")
        expect(btn("结束录音")).to_be_visible()
        page.wait_for_timeout(1380)
        check_sentence()
        snap("small-recording")
        click("结束录音")
        expect(btn("保存单句")).to_be_in_viewport()
        click("保存单句")
        click("查看记录")
        expect(page.locator(".month-grid button.done")).to_have_count(0)
        expect(page.locator(".record-row")).to_contain_text("第 2 句")
        log("短屏切换单句时正文和录音控件同时可见，单句不计打卡")
        short_screen.close()
        bg = open_page(390, 742, "interrupt")
        bg.set_offline(True)
        click("开始录音")
        expect(btn("结束录音")).to_be_visible()
        page.wait_for_timeout(1500)
        page.evaluate(
            """()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))}"""
        )
        expect(btn("播放录音")).to_be_visible()
        page.reload()
        expect(btn("播放录音")).to_be_visible()
        click("确认打卡")
        click("查看记录")
        expect(page.locator(".record-row")).to_have_count(1)
        log("断网后模拟标签隐藏，录音自动结束，刷新恢复并打卡")
        bg.close()
        full = open_page(375, 730, "storage")
        page.evaluate(
            """()=>{window.realPut=IDBObjectStore.prototype.add;IDBObjectStore.prototype.add=function(...args){if(this.name==='audio')throw new DOMException('quota','QuotaExceededError');return realPut.apply(this,args)}}"""
        )
        record()
        expect(page.get_by_text("本机存储不足。", exact=False)).to_be_visible()
        expect(btn("练习记录")).to_be_disabled()
        with page.expect_download() as emergency:
            click("下载录音")
        assert emergency.value.failure() is None
        page.evaluate("()=>IDBObjectStore.prototype.add=realPut")
        click("确认打卡")
        click("查看记录")
        expect(page.locator(".record-row")).to_have_count(1)
        log("模拟空间不足时阻止离开，允许先导出再尝试本机保存")
        full.close()
        race = open_page(1160, 820, "concurrent")
        record()
        inactive = race.new_page()
        inactive.goto(target)
        expect(btn("删除草稿", inactive)).to_be_visible()
        click("确认打卡")
        expect(btn("查看记录")).to_be_visible()
        click("删除草稿", inactive)
        click("确认删除", inactive)
        expect(inactive.get_by_role("alert")).to_contain_text("其他窗口更新或删除")
        click("练习记录", inactive)
        expect(inactive.locator(".record-row")).to_have_count(1)
        expect(inactive.locator(".record-row")).to_contain_text("已打卡")
        click("查看记录")
        expect(page.locator(".record-row")).to_have_count(1)
        log("两个窗口同开草稿，先确认后旧窗口删除被拒绝，本机打卡仍在")
        click("偏好设置", inactive)
        click("清除本机数据", inactive)
        click("今日练习")
        click("逐句练习")
        record(part=True)
        click("确认清除", inactive)
        expect(
            inactive.get_by_text("录音已在其他窗口更新", exact=False)
        ).to_be_visible()
        expect(inactive.get_by_text("2 份录音", exact=False)).to_be_visible()
        click("清除本机数据", inactive)
        click("确认清除", inactive)
        expect(inactive.get_by_text("0 份录音", exact=False)).to_be_visible()
        log("跨窗口清除时保护新增录音，核对后才允许清空")
        race.close()
        legacy_zone = open_page(390, 800, "legacy-zone")
        page.evaluate("""()=>new Promise((resolve,reject)=>{
          const req=indexedDB.open('daily-speech-2:device');
          req.onsuccess=()=>{const db=req.result,tx=db.transaction('preferences','readwrite');
          tx.objectStore('preferences').put({theme:'dark',timeZone:'Invalid/Old'},'display');
          tx.oncomplete=()=>{db.close();resolve(true)};tx.onabort=()=>reject(tx.error)}
        })""")
        page.reload()
        expect(btn("开始录音")).to_be_visible()
        click("偏好设置")
        expect(page.locator("select")).to_have_value("Asia/Shanghai")
        expect(btn("深色")).to_have_attribute("aria-pressed", "true")
        log("旧时区无法识别时仍能打开，保留外观设置")
        legacy_zone.close()
        resume_screen = open_page(360, 650, "resume")
        click("偏好设置")
        click("特大")
        click("今日练习")
        expect(page.locator(".scale-3")).to_have_count(1)
        click("开始录音")
        expect(btn("暂停录音")).to_be_enabled()
        page.wait_for_timeout(1100)
        click("暂停录音")
        page.locator(".workarea").evaluate("e=>e.scrollTop+=145")
        page.wait_for_timeout(120)
        prev = page.locator(".workarea").evaluate("e=>e.scrollTop")
        assert page.locator(".passage").bounding_box()["y"] < -10
        click("继续录音")
        page.wait_for_timeout(450)
        assert abs(page.locator(".workarea").evaluate("e=>e.scrollTop") - prev) < 3
        click("结束录音")
        expect(btn("确认打卡")).to_be_visible()
        log("大字号朗读中途暂停、滚动和继续，保留读到的位置")
        resume_screen.close()
        duration = open_page(414, 840, "duration")
        click("开始录音")
        expect(btn("结束录音")).to_be_visible()
        click("结束录音")
        expect(page.get_by_role("alert")).to_contain_text("过短")
        click("开始录音")
        expect(btn("结束录音")).to_be_visible()
        page.wait_for_timeout(1150)
        page.evaluate(
            """()=>{const now=performance.now.bind(performance);performance.now=()=>now()+180000}"""
        )
        expect(btn("播放录音")).to_be_visible()
        expect(page.locator(".player")).to_contain_text("03:00")
        log("短录音拒绝，模拟时钟达到 180 秒自动停止")
        duration.close()
        assert not errors, errors
        log("浏览器未出现未捕获脚本异常")
    except Exception as e:
        print("ERROR", str(e)[:600], errors)
        snap("bug", True)
        traceback.print_exc(limit=3)
        log("中断", False)
    finally:
        browser.close()
        (root / "web-results.json").write_text(
            json.dumps(results, ensure_ascii=False, indent=2), encoding="utf8"
        )
if not all(r["passed"] for r in results):
    sys.exit(1)
