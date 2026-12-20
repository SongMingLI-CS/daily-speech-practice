import { useEffect, useRef, useState, type FormEvent } from "react";
import { type Account, api, RequestFailure } from "./cloud";
import { LocalConflict, type Preferences, type Clip, type StudioStore } from "./storage";
import { Icon } from "./icons";
import { Choice, Sheet, Notice, sizeText } from "./ui";
import { BackupPanel } from "./backup-panel";
import { nativeAudio } from "./bridge";

function Installation() {
  const [status, setStatus] = useState(() =>
    typeof document === "object" ? document.documentElement.dataset.offlineState : "",
  );
  useEffect(() => {
    const update = () => setStatus(document.documentElement.dataset.offlineState);
    window.addEventListener("practice-install-state", update);
    return () => window.removeEventListener("practice-install-state", update);
  }, []);
  if (!status) return null;
  return (
    <section className="card side">
      <h3>
        <Icon name="phone" />
        添加到主屏幕
      </h3>
      <p className="small" role="status">
        {status === "ready"
          ? "离线资源已就绪。可断网重新打开这个网址。"
          : status === "update"
            ? "有新版本。结束练习并关闭所有练习窗口，重新打开即可更新。"
            : status === "loading"
              ? "正在准备离线资源…"
              : "离线资源暂不可用。请通过 HTTPS 或本机地址重新打开，确认浏览器支持离线缓存。"}
      </p>
      <p className="small muted">
        在 Safari 的分享菜单中选择「添加到主屏幕」。安卓和电脑可使用浏览器菜单中的「安装应用」。
      </p>
      <p className="small muted">独立窗口和浏览器的存储可能分开。更换入口前请先备份录音。</p>
    </section>
  );
}

function StorageProtection() {
  const [status, setStatus] = useState<
    "unsupported" | "ready" | "pending" | "granted" | "declined" | "failed"
  >("unsupported");
  useEffect(() => {
    let active = true;
    const api = navigator.storage;
    if (
      !nativeAudio() &&
      location.protocol !== "file:" &&
      typeof api?.persist === "function" &&
      typeof api.persisted === "function"
    ) {
      void api
        .persisted()
        .then((value) => {
          if (active) setStatus(value ? "granted" : "ready");
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, []);
  if (status === "unsupported") return null;
  async function request() {
    setStatus("pending");
    try {
      setStatus((await navigator.storage.persist()) ? "granted" : "declined");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="storage-help">
      {status !== "granted" && (
        <button className="text-btn" disabled={status === "pending"} onClick={() => void request()}>
          {status === "pending" ? "正在申请…" : "申请保留本站数据"}
        </button>
      )}
      <p role="status" className="small muted">
        {status === "granted"
          ? "已获浏览器持久存储许可。手动清理仍会删除数据，请另存备份。"
          : status === "declined"
            ? "浏览器暂未同意，仍可练习。请及时备份重要录音。"
            : status === "failed"
              ? "申请失败，录音仍保存在此浏览器中。请及时备份。"
              : "减少设备空间不足时被浏览器自动清理的可能。许可适用于整个站点。"}
      </p>
    </div>
  );
}
type Panel = "password" | "name" | "delete" | "clear" | null;
interface Props {
  account: Account | null;
  loginEnabled: boolean;
  store: StudioStore;
  prefs: Preferences;
  change: (delta: Partial<Preferences>) => void;
  saving: boolean;
  clips: Clip[];
  notify: (msg: string) => void;
  logout?: () => Promise<void>;
  canEdit: boolean;
  reset: () => void;
}
export function Settings({
  account,
  loginEnabled,
  store,
  prefs,
  change,
  saving,
  clips,
  notify,
  logout,
  canEdit,
  reset,
}: Props) {
  const [panel, setPanel] = useState<Panel>(null);
  const [name, setName] = useState(account?.name ?? "");
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState(false);
  const submitLock = useRef(false);
  function open(p: Panel) {
    setIssue("");
    setPanel(p);
  }
  const zones = Array.from(
    new Set([
      prefs.timeZone,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      "Asia/Shanghai",
      "Asia/Hong_Kong",
      "Asia/Tokyo",
      "Asia/Singapore",
      "Europe/London",
      "America/New_York",
      "America/Los_Angeles",
      "Australia/Sydney",
      "UTC",
      ...(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []),
    ]),
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitLock.current) return;
    const data: Record<string, FormDataEntryValue> = {};
    new FormData(e.currentTarget).forEach((value, key) => {
      data[key] = value;
    });
    submitLock.current = true;
    setPending(true);
    setIssue("");
    try {
      if (panel === "name") {
        const result = await api<{ name: string }>("account", "PATCH", data);
        setName(result.name);
        notify("昵称已更新");
        window.location.reload();
      } else if (panel === "password") {
        await api("account/password", "POST", data);
        await logout?.();
      } else if (panel === "delete") {
        await api("account", "DELETE", data);
        await store.clear().catch(() => notify("本地副本清理失败，请在浏览器中清除本站存储"));
        await logout?.();
      } else if (panel === "clear") {
        await store.clear(clips);
        reset();
        notify("本机练习数据已清除");
      }
      setPanel(null);
    } catch (err) {
      if (err instanceof LocalConflict) {
        setPanel(null);
        reset();
        notify("录音已在其他窗口更新，未清除。请核对后重试。");
        return;
      }
      setIssue(err instanceof RequestFailure ? err.message : "操作未完成，请稍后重试");
    } finally {
      setPending(false);
      submitLock.current = false;
    }
  }
  return (
    <>
      <div className="page-heading">
        <h1>偏好设置</h1>
        <p>{saving ? "正在保存…" : "更改后自动保存"}</p>
      </div>
      <div className="layout settings">
        <div className="stack">
          <section className="card form-card">
            <h2>练习计划</h2>
            <div className="setting">
              <b>练习语言</b>
              <Choice
                label="练习语言"
                disabled={saving || !canEdit}
                value={prefs.defaultLanguage}
                options={[
                  ["zh", "中文"],
                  ["en", "English"],
                ]}
                onChange={(defaultLanguage) => change({ defaultLanguage })}
              />
            </div>
            <div className="setting">
              <b>每日目标</b>
              <Choice
                label="每日目标"
                disabled={saving || !canEdit}
                value={prefs.dailyCount}
                options={[
                  [1, "1 篇"],
                  [3, "3 篇"],
                  [5, "5 篇"],
                ]}
                onChange={(dailyCount) => change({ dailyCount })}
              />
            </div>
            <label className="setting">
              <b>打卡时区</b>
              <select
                disabled={saving || !canEdit}
                value={prefs.timeZone}
                onChange={(e) => change({ timeZone: e.target.value })}
              >
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
            <p className="small muted">修改时区只影响以后的练习日，已完成的打卡日期会保留。</p>
          </section>
          <section className="card form-card">
            <h2>阅读与声音</h2>
            <div className="setting">
              <b>正文字号</b>
              <Choice
                label="正文字号"
                disabled={saving}
                value={prefs.size}
                options={[
                  [0, "小"],
                  [1, "标准"],
                  [2, "大"],
                  [3, "特大"],
                ]}
                onChange={(size) => change({ size })}
              />
            </div>
            <div className="setting">
              <b>界面外观</b>
              <Choice
                label="界面外观"
                disabled={saving}
                value={prefs.theme}
                options={[
                  ["light", "浅色"],
                  ["dark", "深色"],
                  ["system", "跟随系统"],
                ]}
                onChange={(theme) => change({ theme })}
              />
            </div>
            <div className="setting">
              <b>示范语速</b>
              <Choice
                label="示范语速"
                disabled={saving}
                value={prefs.voiceRate}
                options={[
                  [0.8, "0.8×"],
                  [1, "1×"],
                  [1.2, "1.2×"],
                ]}
                onChange={(voiceRate) => change({ voiceRate })}
              />
            </div>
            <p className="small muted">
              朗读示范需要系统已安装相应语言的离线语音包。录音最长 3
              分钟，切到后台会尝试结束并保存草稿。离开前建议手动结束。
            </p>
            {nativeAudio() && (
              <button className="text-btn" onClick={() => nativeAudio()?.openSettings()}>
                管理麦克风权限
                <Icon name="more" size={15} />
              </button>
            )}
          </section>
        </div>
        <aside className="stack">
          <section className="card side">
            <h3>
              <Icon name={account ? "user" : nativeAudio() ? "phone" : "device"} />
              {account ? name : "本机模式"}
            </h3>
            {account ? (
              <>
                <p className="muted small">{account.email}</p>
                <p className="small">
                  {account.canAssess
                    ? "可主动提交整篇录音，按首次有效提交日计入云端。"
                    : "当前未开放云端转写，仍可保存本机练习。"}
                </p>
                <div className="account-actions">
                  <button onClick={() => open("name")}>
                    修改昵称
                    <Icon name="more" size={17} />
                  </button>
                  <button onClick={() => open("password")}>
                    修改密码
                    <Icon name="more" size={17} />
                  </button>
                  <button onClick={() => void logout?.()}>
                    退出登录
                    <Icon name="more" size={17} />
                  </button>
                  <button className="red" onClick={() => open("delete")}>
                    删除账号
                    <Icon name="more" size={17} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted">
                  无需登录即可练习，录音不会自动上传。本机打卡以确认保存的整篇录音为准。
                </p>
                {loginEnabled && (
                  <a className="primary" href="/login">
                    登录账号
                    <Icon name="next" size={17} />
                  </a>
                )}
              </>
            )}
          </section>
          <section className="card side">
            <h3>
              <Icon name="lock" />
              本机存储
            </h3>
            <p>
              <strong>{clips.length}</strong> 份录音{" · "}
              {sizeText(clips.reduce((n, x) => n + x.bytes, 0))}
            </p>
            <p className="muted small">
              包含未打卡的草稿和单句。
              {nativeAudio() ? "卸载应用或清除应用数据" : "清除本站数据、使用隐私模式或浏览器回收存储"}
              可能丢失录音，请在练习记录中下载重要片段。
            </p>
            <StorageProtection />
            {!account && <BackupPanel store={store} clips={clips} changed={reset} />}
            <button className="text-btn red" disabled={!clips.length} onClick={() => open("clear")}>
              清除本机数据
            </button>
          </section>
          {!account && <Installation />}
        </aside>
      </div>
      {panel && (
        <Sheet
          title={
            { password: "修改密码", delete: "永久删除账号", name: "修改昵称", clear: "清除本机数据" }[
              panel
            ]
          }
          close={() => {
            if (!pending) setPanel(null);
          }}
        >
          <form onSubmit={submit} className="stack">
            {panel === "name" && (
              <label>
                昵称
                <input name="name" required maxLength={40} defaultValue={name} />
              </label>
            )}
            {panel === "password" && (
              <>
                <label>
                  当前密码
                  <input
                    required
                    name="currentPassword"
                    type="password"
                    autoComplete="current-password"
                  />
                </label>
                <label>
                  新密码
                  <input
                    required
                    name="newPassword"
                    type="password"
                    minLength={8}
                    maxLength={72}
                    autoComplete="new-password"
                  />
                </label>
                <p className="muted small">
                  至少 8 个字符，含英文字母和数字，最多 72 字节。更新后所有设备需重新登录。
                </p>
              </>
            )}
            {panel === "delete" && (
              <>
                <p>
                  删除账号、云端成绩、全部账号录音和此设备上的账号副本。操作无法撤销，需在重新登录后十分钟内确认。
                </p>
                <label>
                  输入账号邮箱确认
                  <input required name="email" type="email" />
                </label>
              </>
            )}
            {panel === "clear" && (
              <p>
                这台设备上当前{account ? "账号" : "访客"}的 {clips.length}{" "}
                份录音（含草稿）和阅读偏好将永久删除。云端数据不会改变。
              </p>
            )}
            <Notice text={issue} />
            <div className="row end">
              <button type="button" className="soft" disabled={pending} onClick={() => open(null)}>
                取消
              </button>
              <button
                className={panel === "delete" || panel === "clear" ? "danger" : "primary"}
                disabled={pending}
              >
                {pending
                  ? "处理中…"
                  : panel === "delete"
                    ? "确认删除账号"
                    : panel === "clear"
                      ? "确认清除"
                      : "保存"}
              </button>
            </div>
          </form>
        </Sheet>
      )}
    </>
  );
}
