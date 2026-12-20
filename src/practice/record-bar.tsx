import { useEffect, useRef, useState } from "react";
import { useAudioRecorder, type AudioRecording } from "@/hooks/use-audio-recorder";
import { formatDateKey } from "@/lib/date";

import type { AssessmentStatusPayload } from "@/types/assessment";
import { nativeAudio, exportBlob } from "./bridge";
import { api, assessment, sendClip, RequestFailure, type Account } from "./cloud";
import type { Lesson } from "./library";
import { uid, LocalConflict, type StudioStore, type Clip } from "./storage";
import { Icon } from "./icons";
import { ButtonIcon, Notice, Player, Sheet, clock, pauseAll } from "./ui";

interface Take {
  clip: Clip;
  blob: Blob;
  volatile?: boolean;
}
export interface RecorderProps {
  store: StudioStore;
  lesson: Lesson;
  zone: string;
  sentence: number | null;
  draft?: Clip;
  account: Account | null;
  status?: AssessmentStatusPayload;
  onBusy: (v: boolean) => void;
  changed: () => Promise<void>;
  notify: (v: string) => void;
  onStatus: (id: number, status: AssessmentStatusPayload) => void;
  showHistory: () => void;
  next?: () => void;
}
export async function download(clip: Clip, blob: Blob) {
  const title = clip.lesson.title.replace(/[\\/:*?"<>|]/g, "").slice(0, 36);
  await exportBlob(
    blob,
    `${clip.day}-${title}${clip.sentence !== null ? "-单句" : ""}.${clip.mediaType.startsWith("audio/mp4") ? "m4a" : clip.mediaType.startsWith("audio/ogg") ? "ogg" : "webm"}`,
  );
}

function Waveform({ live, level }: { live: boolean; level: number }) {
  return (
    <div className={"wave" + (live ? " live" : "")} aria-hidden="true">
      {Array.from({ length: 51 }, (_, i) => {
        const envelope = 0.2 + 0.8 * Math.sin((i * Math.PI) / 50) ** 2;
        const amplitude = (Math.cos(1.83 * i) + Math.sin(0.54 * i) + 2.5) / 4.5;
        return (
          <i
            key={i}
            style={{ height: Math.round(3 + (live ? level * 48 : 27) * envelope * amplitude) }}
          />
        );
      })}
    </div>
  );
}

export function RecordBar({
  store,
  lesson,
  zone,
  sentence,
  draft,
  account,
  status,
  onBusy,
  changed,
  notify,
  onStatus,
  showHistory,
  next,
}: RecorderProps) {
  const [take, setTake] = useState<Take | null>(null);
  const [working, setWorking] = useState(false);
  const [issue, setIssue] = useState("");
  const [confirm, setConfirm] = useState<"upload" | "discard" | null>(null);
  const [loading, setLoading] = useState(!!draft);
  const lock = useRef(false);
  const initialized = useRef(false);
  const preview = useRef<HTMLDivElement>(null);
  const scrollAfterStop = useRef(false);
  const scrollOnStart = useRef(false);
  const native = nativeAudio();
  const cloud = !!account?.canAssess && !!lesson.id && sentence === null;
  const waiting = status?.status === "pending" || status?.status === "processing";

  const recorder = useAudioRecorder(async ({ blob, durationMs, nativeId }: AudioRecording) => {
    initialized.current = true;
    scrollAfterStop.current = true;
    const clip: Clip = {
      id: nativeId ?? uid(),
      lesson,
      day: formatDateKey(new Date(), zone),
      savedAt: Date.now(),
      durationMs,
      sentence,
      draft: true,
      bytes: blob.size,
      mediaType: blob.type,
    };
    try {
      const saved = await store.save(clip, blob, take?.clip.draft ? take.clip : undefined);
      if (nativeId) nativeAudio()?.release(nativeId);
      setTake({ clip: saved, blob });
      setIssue("");
      await changed();
    } catch {
      setTake({ clip, blob, volatile: true });
      setIssue("本机存储不足。请先下载这份录音，再释放空间。");
    }
  }, notify);
  const live = recorder.phase !== "idle";
  useEffect(() => {
    if (recorder.phase !== "recording" || !scrollOnStart.current) return;
    scrollOnStart.current = false;
    if (innerWidth > 930 || innerHeight <= 520) return;
    const frame = requestAnimationFrame(() => {
      const area = preview.current;
      const content = area?.closest(".reader-inner")?.querySelector(".passage");
      if (!content || !area) return;
      const top = content.getBoundingClientRect().top;
      if (top > 90 || top < -8) content.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [recorder.phase]);
  useEffect(() => {
    if (live || !take || !scrollAfterStop.current) return;
    scrollAfterStop.current = false;
    preview.current?.scrollIntoView({ block: "nearest" });
  }, [live, take]);
  useEffect(() => {
    // On short screens the recording control switches out of sticky mode
    // when an error is shown. Bring its recovery action into view as well.
    if (!(recorder.error || issue)) return;
    const id = requestAnimationFrame(() => preview.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(id);
  }, [recorder.error, issue]);
  useEffect(() => {
    onBusy(live || working || loading || !!take?.volatile);
  }, [onBusy, live, working, loading, take?.volatile]);
  useEffect(() => {
    if (initialized.current || !draft) return;
    let valid = true;
    store
      .audio(draft.id)
      .then((blob) => {
        if (valid && !initialized.current) {
          initialized.current = true;
          setTake({ clip: draft, blob });
        }
      })
      .catch(() => {
        if (valid) setIssue("草稿读取失败，可到练习记录中重试");
      })
      .finally(() => {
        if (valid) setLoading(false);
      });
    return () => {
      valid = false;
    };
  }, [draft, store]);
  useEffect(() => {
    if (!live && !working && !take?.volatile) return;
    const confirmExit = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", confirmExit);
    return () => window.removeEventListener("beforeunload", confirmExit);
  }, [live, working, take?.volatile]);

  function start() {
    if (lock.current) return;
    pauseAll();
    setIssue("");
    scrollOnStart.current = true;
    void recorder.start(JSON.stringify({ lesson, sentence, zone }));
  }

  async function action(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    setIssue("");
    setConfirm(null);
    try {
      await task();
    } catch (err) {
      setIssue(
        err instanceof RequestFailure || err instanceof LocalConflict
          ? err.message
          : "这次操作未完成，请保留录音后重试。",
      );
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }
  async function saveLocal() {
    if (!take) return;
    const clip = {
      ...take.clip,
      draft: false,
      submittedOnly: false,
      day: formatDateKey(new Date(), zone),
      savedAt: Date.now(),
    };
    const saved = await store.save(clip, take.volatile ? take.blob : undefined);
    if (take.volatile) native?.release(clip.id);
    setTake({ clip: saved, blob: take.blob });
    await changed();
    preview.current?.scrollIntoView({ block: "nearest" });
  }

  async function submit() {
    if (!take || !lesson.id || !cloud || waiting || take.clip.sent) return;
    let clip = take.clip;
    if (!clip.requestId) {
      const revision = status?.revision ?? 0;
      clip = { ...clip, requestId: uid(), revision };
      clip = await store.save(clip, take.volatile ? take.blob : undefined);
      if (take.volatile) native?.release(clip.id);
      setTake({ clip, blob: take.blob });
    }
    try {
      const sent = await sendClip(clip, take.blob);
      const updated = {
        ...clip,
        sent: true,
        draft: false,
        attemptId: sent.attemptId,
        submittedOnly: clip.draft,
        ...(clip.draft ? { savedAt: Date.now(), day: formatDateKey(new Date(), zone) } : {}),
      };

      const initial: AssessmentStatusPayload = {
        status: "pending",
        attemptId: sent.attemptId,
        revision: sent.revision,
        assessment: null,
        effectiveResult: status?.effectiveResult ?? null,
        error: null,
        attempts: 0,
        maxAttempts: 3,
      };
      onStatus(lesson.id, initial);
      try {
        const saved = await store.save(updated);
        setTake({ clip: saved, blob: take.blob });
      } catch {
        // Acknowledged by the service even when the on-device journal failed.
        setTake({ clip: updated, blob: take.blob });
        setIssue("云端已接收，本机状态未能更新。请到云端记录查看进度。");
      }
      await changed();
      preview.current?.scrollIntoView({ block: "nearest" });
      const result = await assessment(lesson.id).catch(() => null);
      if (result) onStatus(lesson.id, result);
    } catch (err) {
      if (
        err instanceof RequestFailure &&
        ["UPLOAD_EXPIRED", "REVISION_CHANGED", "UPLOAD_NOT_FOUND", "BODY_CONFLICT"].includes(err.code)
      ) {
        const fresh = await assessment(lesson.id).catch(() => null);
        if (fresh) onStatus(lesson.id, fresh);
        const pending = { ...clip, requestId: undefined, revision: undefined };
        const saved = await store.save(pending);
        setTake({ clip: saved, blob: take.blob });
      }
      throw err;
    }
  }
  async function discard() {
    if (!take) return;
    if (!take.volatile && take.clip.draft) await store.remove(take.clip);
    native?.release(take.clip.id);
    setTake(null);
    await changed();
  }

  const showPreview = take && !live;
  const showResult = take?.clip.sent && take.clip.attemptId === status?.attemptId;
  const caption = take?.volatile
    ? "请先下载录音"
    : take?.clip.draft
      ? "回听草稿"
      : take?.clip.sent
        ? showResult && status?.status === "completed"
          ? "已完成评分"
          : showResult && status?.status === "failed"
            ? "评分未完成"
            : showResult
              ? "已提交评分"
              : "本机副本"
        : take?.clip.sentence !== null
          ? "单句已保存"
          : "已保存到本机 · 打卡成功";
  return (
    <div
      ref={preview}
      className={
        "record-area" +
        (showPreview ? " preview" : "") +
        (issue || recorder.error || waiting || status?.status === "failed" ? " has-message" : "")
      }
    >
      {recorder.error && <Notice text={recorder.error} />}
      {recorder.error.includes("权限") && native && (
        <button className="text-btn" onClick={() => native.openSettings()}>
          打开应用权限设置
        </button>
      )}
      <Notice text={issue} />
      {showPreview && take ? (
        <>
          <div className="row apart preview-head">
            <strong>
              <Icon name={take.clip.draft ? "headphones" : "ok"} size={19} />
              {caption}
            </strong>
            <div className="row tight">
              <ButtonIcon
                name="download"
                label="下载录音"
                disabled={working}
                onClick={() => void action(() => download(take.clip, take.blob))}
              />
              {take.clip.draft && (
                <ButtonIcon
                  name="trash"
                  label="删除草稿"
                  disabled={working}
                  onClick={() => setConfirm("discard")}
                />
              )}
            </div>
          </div>
          <Player key={take.clip.id} source={take.blob} duration={take.clip.durationMs} />
          <div className="row preview-actions">
            <button className="soft" disabled={working || take.volatile} onClick={start}>
              <Icon name="repeat" size={17} />
              重录
            </button>
            {take.clip.draft ||
            (take.clip.submittedOnly && showResult && status?.status === "failed") ? (
              <button
                className={cloud ? "soft" : "primary"}
                disabled={working}
                onClick={() => void action(saveLocal)}
              >
                <Icon name="check" size={18} />
                {working ? "处理中" : sentence !== null ? "保存单句" : cloud ? "存到本机" : "确认打卡"}
              </button>
            ) : (
              <button className="soft" disabled={working} onClick={showHistory}>
                查看记录
              </button>
            )}
            {cloud && !take.clip.sent && (
              <button
                className="primary"
                disabled={working || waiting || take.volatile}
                onClick={() => setConfirm("upload")}
              >
                <Icon name="upload" size={18} />
                {waiting ? "处理中" : "提交评分"}
              </button>
            )}
            {!take.clip.draft &&
              next &&
              (!cloud || take.clip.sent) &&
              !(showResult && status?.status === "failed") && (
                <button className="primary" onClick={next}>
                  下一篇
                  <Icon name="next" size={18} />
                </button>
              )}
          </div>
        </>
      ) : (
        <div className={"console" + (live ? " recording" : "")}>
          <div className="meter">
            <Waveform live={live} level={recorder.level} />
            <span className="timer">
              {clock(recorder.elapsed)} <span>/ 03:00</span>
            </span>
          </div>
          {recorder.phase === "idle" ? (
            <button className="primary record" disabled={loading || working} onClick={start}>
              <Icon name="mic" size={23} />
              {loading ? "恢复中…" : sentence === null ? "开始录音" : "录制单句"}
            </button>
          ) : recorder.phase === "requesting" ? (
            <button className="soft" onClick={recorder.cancel}>
              取消授权等待
            </button>
          ) : recorder.phase === "finishing" ? (
            <span role="status">正在保存草稿…</span>
          ) : (
            <div className="row live-actions">
              <ButtonIcon
                name={recorder.phase === "paused" ? "play" : "pause"}
                label={recorder.phase === "paused" ? "继续录音" : "暂停录音"}
                onClick={recorder.pause}
              />
              <button className="primary stop" onClick={recorder.stop}>
                <Icon name="stop" size={18} />
                结束录音
              </button>
            </div>
          )}
        </div>
      )}
      <div className="privacy" role="status">
        {recorder.phase === "recording" ? (
          <>
            <i className="live-dot" aria-hidden="true" />
            录音中 · 结束后先回听，满三分钟自动停止
          </>
        ) : recorder.phase === "paused" ? (
          "已暂停，点击继续或结束录音"
        ) : recorder.phase === "requesting" ? (
          "请在系统提示中允许麦克风权限"
        ) : take?.clip.draft ? (
          sentence === null ? (
            "草稿未打卡，确认后保存到练习记录"
          ) : (
            "单句草稿仅供回听与复练"
          )
        ) : take?.clip.sent ? (
          showResult && status?.status === "completed" ? (
            "云端已打卡，本机副本仍可回听"
          ) : showResult ? (
            "本机副本已保留，评分成功后计入云端打卡"
          ) : (
            "此处回听的是本机副本，云端以最近有效录音为准"
          )
        ) : (
          <>
            <Icon name="lock" size={14} />
            {account ? "录音先存本机，主动提交后才会上传" : "录音仅保存在本机，可随时回听和删除"}
          </>
        )}
      </div>
      {confirm && (
        <Sheet
          title={confirm === "discard" ? "删除这份草稿？" : "提交云端评分？"}
          close={() => setConfirm(null)}
        >
          <p>
            {confirm === "discard"
              ? "草稿删除后无法恢复。之前打卡的录音会保留。"
              : "本次整篇录音将上传到账号并交给转写服务处理。" +
                (account?.coach ? "转写文字还将用于生成文字建议。" : "") +
                "新结果成功后替换该题上一次云端录音与成绩，本机副本会保留。覆盖率反映文字匹配情况，不能评价发音。"}
          </p>
          <div className="row end">
            <button className="soft" onClick={() => setConfirm(null)}>
              取消
            </button>
            <button
              className={confirm === "discard" ? "danger" : "primary"}
              onClick={() => void action(confirm === "discard" ? discard : submit)}
            >
              {confirm === "discard" ? "确认删除" : "确认提交"}
            </button>
          </div>
        </Sheet>
      )}
      {account && sentence === null && status?.status === "failed" && (
        <div className="notice">
          <span>{status.error}</span>
          {status.retryable && lesson.id && (
            <button
              className="text-btn"
              disabled={working}
              onClick={() =>
                void action(async () => {
                  const result = await api<AssessmentStatusPayload>("assessments", "POST", {
                    exerciseId: lesson.id,
                    attemptId: status.attemptId,
                  });
                  onStatus(lesson.id!, result);
                })
              }
            >
              重试评分
            </button>
          )}
        </div>
      )}
      {waiting && sentence === null && (
        <p className="small muted" role="status">
          云端正在处理，离开页面也能继续。已有成绩在新结果成功前保留。
        </p>
      )}
    </div>
  );
}
