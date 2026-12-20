"""Replay only packaged WebView assets, injecting a synthetic bridge instead of Java."""

import base64
import os
import secrets
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from fixtures import root, site
from playwright.sync_api import expect, sync_playwright

base = "https://practice.localhost/"
with tempfile.TemporaryDirectory(prefix="daily-tone-") as tmp:
    fixture = Path(tmp) / "tone.m4a"
    subprocess.run(
        [
            os.getenv("PRACTICE_FFMPEG", "ffmpeg"),
            "-nostdin",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=350:duration=7.4:sample_rate=44100",
            "-c:a",
            "aac",
            "-b:a",
            "96k",
            str(fixture),
        ],
        check=True,
        timeout=20,
    )
    audio = fixture.read_bytes()
apk = site / "android/build/DailySpeech-test.apk"
with zipfile.ZipFile(apk) as z:
    assets = {
        item[7:]: z.read(item) for item in z.namelist() if item.startswith("assets/")
    }
    assert set(assets) == {"android.html", "studio.css", "studio.js"}
    for name, data in assets.items():
        assert data == (site / "out/offline" / name).read_bytes(), name
print("PASS packaged script, stylesheet and page match the offline build")
faults = []
external = []


def deliver(r):
    uri = r.request.url
    if uri.startswith(base) and uri[len(base) :] in assets:
        name = uri[len(base) :]
        r.fulfill(
            status=200,
            content_type={
                "js": "application/javascript",
                "css": "text/css",
                "html": "text/html",
            }[name.split(".")[-1]]
            + "; charset=utf-8",
            body=assets[name],
        )
    else:
        if not uri.startswith(("blob:", "data:")):
            external.append(uri.split(":")[0])
        r.abort()


def btn(n):
    return page.get_by_role("button", name=n, exact=True)


def click(n):
    btn(n).click()


def send(js):
    return page.evaluate(js)


def snap(n):
    page.screenshot(path=root / ("bridge-" + n + ".png"))


def load():
    page.goto(base + "android.html")
    expect(btn("开始录音")).to_be_visible()


def record():
    click("开始录音")
    expect(btn("结束录音")).to_be_visible()
    expect(page.locator(".timer")).to_contain_text("00:03")
    click("暂停录音")
    expect(btn("继续录音")).to_be_visible()
    send("window.practiceEvent({kind:'progress',id:last,duration:8200,peak:0})")
    expect(page.locator(".timer")).to_contain_text("00:03")
    click("继续录音")
    click("结束录音")
    expect(btn("播放录音")).to_be_visible()


def back():
    return send("window.onPracticeBack()")


js = """
const sound=window.fixtureSound=atob('SAMPLE');
window.reads=[];window.out=[];
const event=(kind,id,extra={})=>setTimeout(()=>window.practiceEvent({kind,id,...extra}),10)
window.PracticeAndroid={

 start(id,context){
  if(window.deny){event('error',id,{message:'未开启麦克风权限。'});return;}
  window.last=id;
  sessionStorage.setItem('ctx',context);event('start',id);event('progress',id,{duration:3200,peak:4300})
 },
 pause(id,value){event(value?'paused':'resumed',id)},
 stop(id){sessionStorage.setItem('recording',id);event('ready',id,{bytes:sound.length,duration:180000})},
 cancel(id){window.cancelled=id},
 context(id){return sessionStorage.getItem('ctx')||''},
 read(id,offset){reads.push(offset);return window.short?'':btoa(sound.slice(offset,offset+49152))},
 release(id){window.released=id;sessionStorage.removeItem('recording')},
 speak(text,lang,rate){window.spoken={text,lang,rate};event('speechError','',{message:'请安装对应语言的离线语音包'})},
 quiet(){},
 beginPlay(id,bytes){window.clip={id,bytes,blocks:[]}},
 addPlayData(id,s){clip.blocks.push(atob(s));return clip.id===id},
 play(id,position,rate){
   window.playOK=clip.id===id&&clip.bytes===sound.length&&clip.blocks.join('')===sound
   window.dispatchEvent(new CustomEvent('practice-playback',{detail:{id,state:'playing',position:2200}}))
 },
 stopPlay(id){window.stopped=id},
 changePlay(id,position,rate){window.adjusted={id,position,rate}},
 exportFile(name,type){window.file={name,type};out.length=0;},
 writeChunk(s){out.push(atob(s))},
 pickBackup(id){setTimeout(()=>window.dispatchEvent(new CustomEvent('practice-backup',{detail:{id,bytes:window.backup.length}})),15)},
 readBackup(id,offset){return btoa(window.backup.slice(offset,offset+49152))},
 releaseBackup(id){window.backupReleased=id},
 finishFile(id){if(file.type==="application/octet-stream"){
   window.backup=out.join("");
   const emit=(request,status)=>window.dispatchEvent(new CustomEvent('practice-export',{detail:{id:request,status}}))
   if(window.lastRequest)emit(window.lastRequest,'verified');
   window.lastRequest=id;
   if(window.exportResult!=='hold')setTimeout(()=>emit(id,window.exportResult||'verified'),25);
   return;
 }window.complete=(out.join('')===sound);window.dispatchEvent(new CustomEvent('practice-notice',{detail:'录音已导出'}));},
 openSettings(){window.wasOpened=true},
 setDark(value){document.documentElement.dataset.mockDark=String(value)},
 restore(){
  const id=sessionStorage.getItem('recording');
  if(id)setTimeout(()=>window.dispatchEvent(new CustomEvent('restore-practice',{detail:{id,duration:86000,bytes:sound.length,savedAt:Date.now()-3200}})),60)
 }
}
""".replace("SAMPLE", base64.b64encode(audio).decode("ascii"))
with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        args=[
            "--disable-background-networking",
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
        ],
    )
    ctx = browser.new_context(
        viewport={"width": 360, "height": 741},
        locale="zh-CN",
        timezone_id="Asia/Shanghai",
        is_mobile=True,
        has_touch=True,
    )
    ctx.add_init_script(script=js)
    ctx.route("**/*", deliver)
    page = ctx.new_page()
    page.set_default_timeout(6500)
    page.on("pageerror", lambda e: faults.append(str(e)[:96]))
    try:
        load()
        snap("home")
        send("window.deny=true")
        click("开始录音")
        expect(btn("打开应用权限设置")).to_be_visible()
        click("打开应用权限设置")
        assert send("window.wasOpened")
        send("window.deny=false")
        click("听示范")
        expect(page.get_by_text("请安装对应语言的离线语音包")).to_be_visible()
        assert send("window.spoken.lang") == "zh-CN"
        print("PASS permission rejection, system settings and offline TTS error")
        record()
        expect(page.locator(".player")).to_contain_text("00:07")
        snap("replay")
        assert send(
            "window.released===window.last && reads.length>1 && reads[1]===49152"
        )
        click("播放录音")
        expect(page.locator(".player")).to_contain_text("00:02")
        assert send("window.playOK")
        click("切换回听倍速")
        assert send("window.adjusted.rate===1.25")
        click("暂停录音")
        assert send("window.stopped===clip.id")
        print("PASS byte-exact native playback, progress, pause and speed control")
        click("下载录音")
        expect(page.locator(".toast")).to_have_text("录音已导出")
        assert send("window.complete===true")
        assert send(
            'out.length>1 && file.type==="audio/mp4" && file.name.endsWith(".m4a")'
        )
        print("PASS start/pause/resume/finish, byte-exact AAC chunk import and export")
        click("确认打卡")
        click("查看记录")
        page.locator(".record-row").first.click()
        click("下载录音")
        expect(page.locator(".toast")).to_have_text("录音已导出")
        assert back()
        expect(page.locator("dialog")).to_have_count(0)
        assert back()
        expect(btn("开始录音")).to_be_visible()
        click("专注朗读")
        assert back()
        expect(btn("专注朗读")).to_be_visible()
        assert not back()
        click("偏好设置")
        click("深色")
        expect(page.locator("html")).to_have_attribute("data-mock-dark", "true")
        assert back()
        print("PASS dialog, settings, theme and native back dispatch")
        send("window.short=true")
        click("开始录音")
        expect(btn("结束录音")).to_be_visible()
        assert back()
        click("结束录音")
        expect(page.get_by_text("无法读取录音，请重新打开应用恢复草稿")).to_be_visible()
        assert send("!!sessionStorage.getItem('recording')")
        page.reload()
        expect(btn("播放录音")).to_be_visible()
        assert send('!sessionStorage.getItem("recording")')
        click("练习记录")
        expect(page.locator(".record-row")).to_have_count(2)
        page.reload()
        expect(page.locator(".record-row")).to_have_count(2)
        expect(page.locator(".record-row").filter(has_text="00:07")).to_have_count(2)
        print(
            "PASS duration from M4A replaces stale 180s and 86s values on new take and recovery"
        )
        print(
            "PASS failed read retains native recording, relaunch restores one draft next to completed clip"
        )
        click("偏好设置")
        secret = secrets.token_hex(16)
        click("备份录音")
        page.get_by_label("备份口令", exact=True).fill(secret)
        page.get_by_label("再次输入口令", exact=True).fill(secret)
        click("生成加密备份")
        send("window.exportResult='cancelled'")
        click("保存备份文件")
        expect(page.get_by_role("dialog").get_by_role("alert")).to_contain_text(
            "已取消保存"
        )
        original_pack = send("window.backup.length")
        send("window.firstPack=window.backup;window.exportResult='failed'")
        click("保存备份文件")
        expect(page.get_by_role("dialog").get_by_role("alert")).to_contain_text(
            "保存失败"
        )
        send("window.exportResult='unverified'")
        click("保存备份文件")
        expect(page.get_by_role("dialog").get_by_role("alert")).to_contain_text(
            "无法核对"
        )
        send("window.previousRequest=window.lastRequest;window.exportResult='hold'")
        click("保存备份文件")
        page.wait_for_function(
            "() => !!window.lastRequest && window.lastRequest !== window.previousRequest"
        )
        expect(page.get_by_role("dialog")).to_have_count(1)
        expect(btn("等待系统保存…")).to_be_disabled()
        assert send("window.backup===window.firstPack && !!window.lastRequest")
        assert original_pack == send("window.backup.length")
        send(
            "window.dispatchEvent(new CustomEvent('practice-export',{detail:{id:lastRequest,status:'verified'}}))"
        )
        expect(page.get_by_role("dialog")).to_have_count(0)
        expect(page.get_by_text("已保存并核对第 1 / 1 包", exact=False)).to_be_visible()
        print(
            "PASS cancelled, failed, unverified and stale export replies cannot claim success; retry preserves the archive"
        )
        assert send(
            'file.name.endsWith(".speechpack") && backup.startsWith("DSPBK001") && backup.length > 2*fixtureSound.length && !backup.includes(fixtureSound.slice(0,256))'
        )
        click("清除本机数据")
        click("确认清除")
        expect(btn("备份录音")).to_be_disabled()
        click("恢复备份")
        click("选择备份文件")
        expect(btn("校验备份")).to_be_enabled()
        assert send("!!window.backupReleased")
        page.get_by_label("备份口令", exact=True).fill(secret)
        click("校验备份")
        expect(page.locator("dialog")).to_contain_text("可新增 2 份")
        click("确认合并")
        expect(page.get_by_text("已恢复 2 份录音", exact=False)).to_be_visible()
        click("练习记录")
        expect(page.locator(".record-row")).to_have_count(2)
        page.locator(".record-row").first.click()
        click("播放录音")
        expect(page.locator(".player")).to_contain_text("00:02")
        assert send("window.playOK")
        print(
            "PASS encrypted backup uses the chunk bridge, restore keeps both AAC clips playable"
        )
        # Use a second storage origin and the actual single-file version.
        # Only the Android bridge is simulated; the browser records real WebM bytes.
        android_page = page
        click("关闭")
        android_archive = base64.b64decode(send("btoa(backup)"))
        web_context = browser.new_context(
            viewport={"width": 1160, "height": 820},
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
        )
        web_context.route(
            "**/*",
            lambda r: (
                r.continue_()
                if r.request.url.startswith(("file:", "blob:", "data:"))
                else r.abort()
            ),
        )
        page = web_context.new_page()
        page.on("pageerror", lambda e: faults.append(str(e)[:96]))
        page.goto((site / "out/offline/index.html").as_uri())
        click("偏好设置")
        click("恢复备份")
        page.locator("input[type=file]").set_input_files(
            {
                "name": "transfer.speechpack",
                "mimeType": "application/octet-stream",
                "buffer": android_archive,
            }
        )
        page.get_by_label("备份口令", exact=True).fill(secret)
        click("校验备份")
        expect(page.locator("dialog")).to_contain_text("可新增 2 份")
        click("确认合并")
        click("练习记录")
        expect(page.locator(".record-row")).to_have_count(2)
        page.locator(".record-row").last.click()
        with page.expect_download() as copy:
            click("下载录音")
        assert copy.value.path().read_bytes() == audio
        click("关闭")
        click("今日练习")
        click("English")
        expect(page.locator(".passage")).to_have_attribute("lang", "en")
        click("开始录音")
        expect(btn("结束录音")).to_be_enabled()
        page.wait_for_timeout(2300)
        click("结束录音")
        with page.expect_download() as original:
            click("下载录音")
        webm = original.value.path().read_bytes()
        assert webm[:4] == bytes((26, 69, 223, 163))
        click("确认打卡")
        click("偏好设置")
        click("备份录音")
        page.get_by_label("备份口令", exact=True).fill(secret)
        page.get_by_label("再次输入口令", exact=True).fill(secret)
        click("生成加密备份")
        with page.expect_download() as saved:
            click("保存备份文件")
        mixed = saved.value.path().read_bytes()
        web_context.close()
        page = android_page
        page.evaluate(
            "(s)=>{window.backup=atob(s);}", base64.b64encode(mixed).decode("ascii")
        )
        click("偏好设置")
        click("恢复备份")
        click("选择备份文件")
        expect(btn("校验备份")).to_be_enabled()
        page.get_by_label("备份口令", exact=True).fill(secret)
        click("校验备份")
        expect(page.locator("dialog")).to_contain_text("可新增 1 份，已有 2 份")
        click("确认合并")
        expect(page.get_by_text("已恢复 1 份录音", exact=False)).to_be_visible()
        click("练习记录")
        expect(page.locator(".record-row")).to_have_count(3)
        page.locator(".record-row").first.click()
        click("播放录音")
        expect(page.locator(".player")).to_contain_text("00:02")
        page.wait_for_function(
            "(n)=>window.clip?.bytes===n && clip.blocks.join('').length===n",
            arg=len(webm),
        )
        assert base64.b64decode(send("btoa(clip.blocks.join(''))")) == webm
        print(
            "PASS real standalone and APK assets exchange a mixed archive, original AAC and WebM bytes match, duplicate IDs skipped"
        )
        assert not faults and not external
        print(
            "PASS no outside page or network requests, no unhandled exceptions in bridge simulation"
        )
    except Exception as e:  # noqa: BLE001 -- keep form values and raw browser errors out of logs
        import traceback

        print(
            "FAIL",
            type(e).__name__,
            [
                (Path(t.filename).name, t.lineno)
                for t in traceback.extract_tb(e.__traceback__)
                if t.filename.endswith("qa-apk.py")
            ],
            len(faults),
            len(external),
        )
        snap("bug")
        sys.exit(1)
    finally:
        browser.close()
