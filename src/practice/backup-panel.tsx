import { useRef, useState, type FormEvent } from "react";
import { exportBlob, nativeAudio, pickAndroidBackup } from "./bridge";
import { groupBackups, MAX_PACK, pack, unpack, type Row } from "./backup";
import { Icon } from "./icons";
import { LocalConflict, type Clip, type StudioStore } from "./storage";
import { Notice, Sheet, sizeText, pauseAll } from "./ui";

interface Props {
  store: StudioStore;
  clips: Clip[];
  changed: () => void;
}
type Mode = "backup" | "restore";
export function BackupPanel({ store, clips, changed }: Props) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [batch, setBatch] = useState(0);
  const [file, setFile] = useState<Blob | null>(null);
  const [ready, setReady] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<Row[] | null>(null);
  const [issue, setIssue] = useState("");
  const [result, setResult] = useState("");
  const [pending, setPending] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const lock = useRef(false);
  const exporting = mode === "backup";
  const available = typeof crypto === "object" && !!crypto.subtle;
  const { groups, skipped } = groupBackups(clips);
  const selected = groups[batch] ?? [];
  const fileName = useRef("");
  const known = new Set(clips.map((c) => c.id));
  const count = preview?.filter((item) => !known.has(item.clip.id)).length ?? 0;
  const dateRange = (group: Clip[]) =>
    group.length ? group[group.length - 1].day + " 至 " + group[0].day : "";
  function open(next: Mode | null) {
    if (lock.current) return;
    pauseAll();
    setMode(next);
    setIssue("");
    setPreview(null);
    setFile(null);
    setBatch(0);
    setReady(null);
    if (next) setResult("");
    form.current?.reset();
  }
  function choose(value: Blob | null) {
    setPreview(null);
    setIssue("");
    setFile(null);
    if (!value) return;
    if (value.size < 56 || value.size > MAX_PACK) {
      setIssue("文件大小不符合要求，请选择应用导出的 .speechpack 文件。");
      return;
    }
    setFile(value);
  }
  async function act(label: string, task: () => Promise<void>, failure: string) {
    if (lock.current) return;
    lock.current = true;
    setPending(label);
    setIssue("");
    try {
      await task();
    } catch (err) {
      setIssue(err instanceof LocalConflict ? err.message : failure);
    } finally {
      lock.current = false;
      setPending("");
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current) return;
    if (preview) {
      await act(
        "正在写入本机…",
        async () => {
          const added = await store.mergeBackup(preview);
          setResult("已恢复 " + added + " 份录音，跳过 " + (preview.length - added) + " 份已有记录。");
          setPreview(null);
          setFile(null);
          setMode(null);
          changed();
        },
        "未能保存，已有记录保持不变。请检查剩余空间后重试。",
      );
      return;
    }
    if (ready) {
      const name = fileName.current;
      await act(
        nativeAudio() ? "等待系统保存…" : "准备导出…",
        async () => {
          const result = await exportBlob(ready, name);
          if (nativeAudio() && result !== "verified") {
            setIssue(
              result === "cancelled"
                ? "已取消保存。可直接重试，也可关闭窗口。"
                : result === "unverified"
                  ? "无法核对文件。请先在另一台设备恢复验证，或换个位置重新保存。"
                  : "保存失败或文件不完整。请检查空间，换个位置重新保存。",
            );
            return;
          }
          const part = "第 " + (batch + 1) + " / " + groups.length + " 包";
          setResult(
            (result === "verified"
              ? "已保存并核对" + part + "。"
              : "请在浏览器下载列表检查" + part + "。") +
              (groups.length > 1 ? "请逐包保存。" : "") +
              "换设备后请先恢复并回听。",
          );
          setMode(null);
          setReady(null);
        },
        "导出失败，请检查系统文件权限后重试。",
      );
      return;
    }
    const fields = new FormData(e.currentTarget);
    const password = String(fields.get("pass") ?? "");
    if (password.trim().length < 10 || password.length > 128) {
      setIssue("请使用 10 到 128 个字符的备份口令。");
      return;
    }
    if (exporting) {
      if (password !== fields.get("again")) {
        setIssue("两次口令不一致，请重新输入。");
        return;
      }
      await act(
        "正在加密…",
        async () => {
          const copy = await pack(await store.snapshot(selected), password);
          fileName.current =
            "每日口才打卡-" +
            selected[0].day +
            "-" +
            (batch + 1) +
            "of" +
            groups.length +
            ".speechpack";
          setReady(copy);
          form.current?.reset();
        },
        "无法制作备份。请确认录音完整，并检查设备是否支持本机加密。",
      );
    } else if (file) {
      await act(
        "正在校验备份…",
        async () => {
          const rows = await unpack(file, password);
          setPreview(rows);
          form.current?.reset();
        },
        "口令不正确或文件已损坏。本机数据没有改变。",
      );
    } else setIssue("请先选择备份文件。");
  }
  if (!available)
    return <p className="small muted">当前环境不支持加密备份。可在练习记录里逐条下载原音。</p>;
  return (
    <>
      <div className="backup-options">
        <button className="soft" disabled={!groups.length} onClick={() => open("backup")}>
          <Icon name="save" size={16} />
          备份录音
        </button>
        <button className="soft" onClick={() => open("restore")}>
          <Icon name="repeat" size={16} />
          恢复备份
        </button>
      </div>
      {!!skipped.length && (
        <p className="small muted">{skipped.length} 份录音超过 19 MB，仅支持在练习记录中单独下载。</p>
      )}
      {result && (
        <p className="small" role="status">
          {result}
        </p>
      )}
      {mode && (
        <Sheet title={exporting ? "加密备份录音" : "恢复本机练习"} close={() => open(null)}>
          <form className="backup-form" onSubmit={submit} ref={form} autoComplete="off">
            {exporting ? (
              <>
                {groups.length > 1 && !ready && (
                  <label>
                    选择分包，完整迁移需逐个导出
                    <select
                      disabled={!!pending}
                      value={batch}
                      onChange={(e) => setBatch(Number(e.target.value))}
                    >
                      {groups.map((g, i) => (
                        <option key={g[0].id} value={i}>
                          第 {i + 1} / {groups.length} 包 · {g.length} 份 ·{" "}
                          {sizeText(g.reduce((n, c) => n + c.bytes, 0))}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="summary">
                  <b>
                    {ready ? "备份已加密" : "本机录音"} · {selected.length} 份
                  </b>
                  <span className="small">
                    {dateRange(selected)}
                    {" · "}
                    {sizeText(ready?.size ?? selected.reduce((n, c) => n + c.bytes, 0))}
                  </span>
                </div>
                <p className="small muted">
                  仅包含本机材料、原音、打卡状态和草稿。换设备后可在本机模式恢复，账号和设置保留原样。
                </p>
                <p className="warning">
                  请单独保管口令，遗忘后无法找回。先在新设备上验证能回听，再清理旧设备。
                </p>
              </>
            ) : preview ? (
              <div className="summary">
                <b>
                  可新增 {count} 份，已有 {preview.length - count} 份
                </b>
                <span className="small">
                  含整篇打卡 {preview.filter((x) => !x.clip.draft && x.clip.sentence === null).length}{" "}
                  份，单句与草稿会一并保留。已有记录优先。
                </span>
              </div>
            ) : (
              <>
                <p className="small muted">
                  选择自己保存的 .speechpack
                  文件。先校验，再确认合并。已有录音不会被覆盖，回听格式取决于设备支持。
                </p>
                {!nativeAudio() && (
                  <input
                    hidden
                    ref={input}
                    aria-label="备份文件"
                    type="file"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      choose(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                )}
                <button
                  type="button"
                  className="soft choose-backup"
                  disabled={!!pending}
                  onClick={() => {
                    if (nativeAudio())
                      void act(
                        "正在选择备份…",
                        async () => choose(await pickAndroidBackup()),
                        "无法读取，请重新选择本机的 .speechpack 备份。",
                      );
                    else input.current?.click();
                  }}
                >
                  <Icon name="save" size={18} />
                  <span>{file ? "已选择 " + sizeText(file.size) + " · 重新选择" : "选择备份文件"}</span>
                </button>
              </>
            )}
            {!ready && !preview && (
              <>
                <label>
                  备份口令
                  <input
                    type="password"
                    name="pass"
                    autoComplete="new-password"
                    disabled={!!pending}
                    required
                    minLength={10}
                    maxLength={128}
                    placeholder={exporting ? "至少 10 个字符，请勿沿用登录密码" : "请输入导出时的口令"}
                  />
                </label>
                {exporting && (
                  <label>
                    再次输入口令
                    <input
                      type="password"
                      name="again"
                      autoComplete="new-password"
                      disabled={!!pending}
                      required
                      minLength={10}
                      maxLength={128}
                    />
                  </label>
                )}
              </>
            )}
            <Notice text={issue} />
            <div className="row actions">
              <button type="button" className="soft" disabled={!!pending} onClick={() => open(null)}>
                取消
              </button>
              <button className="primary" disabled={!!pending || (!exporting && !file)}>
                {pending ||
                  (ready
                    ? "保存备份文件"
                    : preview
                      ? "确认合并"
                      : exporting
                        ? "生成加密备份"
                        : "校验备份")}
              </button>
            </div>
          </form>
        </Sheet>
      )}
    </>
  );
}
