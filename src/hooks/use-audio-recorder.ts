import { useCallback, useEffect, useRef, useState } from "react";
import { nativeAudio, readAndroid, type NativeEvent } from "@/practice/bridge";
import { uid } from "@/practice/storage";

type Phase = "idle" | "requesting" | "recording" | "paused" | "finishing";
export interface AudioRecording {
  blob: Blob;
  durationMs: number;
  nativeId?: string;
}
const MAX = 180000;
export function useAudioRecorder(
  onClip: (result: AudioRecording) => Promise<void>,
  notify: (message: string) => void,
) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const session = useRef("");
  const current = useRef<Phase>("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const context = useRef<AudioContext | null>(null);
  const meter = useRef<AnalyserNode | null>(null);
  const anchor = useRef(0),
    spent = useRef(0),
    callback = useRef(onClip);
  useEffect(() => {
    callback.current = onClip;
  }, [onClip]);

  const dispose = useCallback(() => {
    const r = recorder.current;
    if (r) {
      r.ondataavailable = r.onstop = r.onerror = null;
      if (r.state !== "inactive")
        try {
          r.stop();
        } catch {}
    }
    recorder.current = null;
    stream.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    stream.current = null;
    void context.current?.close().catch(() => {});
    context.current = null;
    meter.current = null;
  }, []);

  const move = useCallback((p: Phase) => {
    current.current = p;
    setPhase(p);
  }, []);
  const reset = useCallback(
    (msg = "") => {
      session.current = "";
      dispose();
      move("idle");
      setElapsed(0);
      setLevel(0);
      setError(msg);
    },
    [dispose, move],
  );

  const finish = useCallback(
    async (id: string, clip: AudioRecording) => {
      if (session.current !== id) return;
      move("finishing");
      dispose();
      if (clip.durationMs < 1000 || clip.blob.size < 16 || clip.blob.size > 20971520) {
        if (clip.nativeId) nativeAudio()?.release(id);
        reset("这段录音过短或无效，请至少朗读一秒。");
        return;
      }
      try {
        await callback.current(clip);
        if (session.current === id) reset();
      } catch {
        if (session.current === id) reset("存储空间不足，请先导出录音。");
      }
    },
    [dispose, move, reset],
  );

  const cancel = useCallback(() => {
    if (session.current) nativeAudio()?.cancel(session.current);
    reset();
  }, [reset]);
  const stop = useCallback(() => {
    const state = current.current;
    if (state !== "recording" && state !== "paused") return;
    if (state === "recording") spent.current += performance.now() - anchor.current;
    move("finishing");
    const bridge = nativeAudio();
    if (bridge) {
      bridge.stop(session.current);
      return;
    }
    try {
      recorder.current?.stop();
    } catch {
      reset("录音意外中断，请重试");
    }
  }, [move, reset]);

  const pause = useCallback(() => {
    const was = current.current;
    if (!["paused", "recording"].includes(was)) return;
    const bridge = nativeAudio();
    if (bridge) {
      bridge.pause(session.current, was === "recording");
      return;
    }
    try {
      if (was === "recording") {
        recorder.current?.pause();
        spent.current += performance.now() - anchor.current;
        move("paused");
        setLevel(0);
      } else {
        recorder.current?.resume();
        anchor.current = performance.now();
        move("recording");
      }
    } catch {
      stop();
    }
  }, [move, stop]);

  const start = useCallback(
    async (contextJson: string) => {
      if (session.current) return;
      const id = uid();
      session.current = id;
      setError("");
      spent.current = 0;
      move("requesting");
      const bridge = nativeAudio();
      if (bridge) {
        try {
          bridge.start(id, contextJson);
        } catch {
          reset("系统录音服务暂不可用，请重新打开应用。");
        }
        return;
      }
      if (!window.isSecureContext) {
        reset("当前页面无法使用麦克风。请通过 HTTPS 或本机地址打开。");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        reset("此浏览器不支持录音。仍可阅读、练习和管理备份，录音请使用新版系统浏览器。");
        return;
      }
      try {
        const audio = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
        if (session.current !== id) {
          audio.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = audio;
        const mimeType = [
          "audio/webm;codecs=opus",
          "audio/ogg;codecs=opus",
          "audio/mp4",
          "audio/webm",
        ].find((t) => MediaRecorder.isTypeSupported?.(t));
        const r = new MediaRecorder(audio, {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: 96000,
        });
        recorder.current = r;
        const chunks: Blob[] = [];
        r.ondataavailable = (e) => {
          if (e.data.size) chunks.push(e.data);
        };
        r.onerror = () => {
          if (session.current === id) reset("录音中断，请检查麦克风后重试");
        };
        r.onstop = () => {
          if (session.current !== id) return;
          if (current.current === "recording") spent.current += performance.now() - anchor.current;
          const durationMs = Math.min(MAX, Math.round(spent.current));
          void finish(id, {
            durationMs,
            blob: new Blob(chunks, { type: r.mimeType || chunks[0]?.type || mimeType }),
          });
        };
        audio.getTracks().forEach((t) => {
          t.onended = () => {
            if (session.current === id) stop();
          };
        });
        try {
          const ctx = new AudioContext();
          context.current = ctx;
          const analyzer = ctx.createAnalyser();
          analyzer.fftSize = 256;
          meter.current = analyzer;
          ctx.createMediaStreamSource(audio).connect(analyzer);
          void ctx.resume().catch(() => {});
        } catch {
          /* Recording can work without a live level display. */
        }
        r.start(500);
        anchor.current = performance.now();
        move("recording");
      } catch (e) {
        if (session.current !== id) return;
        const name = (e as DOMException).name;
        reset(
          name === "NotAllowedError"
            ? "麦克风权限未开启。请在浏览器的网站设置中允许使用麦克风，再点击开始录音。"
            : name === "NotFoundError"
              ? "没有找到麦克风，请连接录音设备后重试。"
              : "无法使用麦克风，请检查它是否被占用。",
        );
      }
    },
    [finish, move, reset, stop],
  );

  useEffect(() => {
    // On Android the native recorder owns time and audio levels. A synchronous
    // JS-to-Java call per animation tick can starve input on older WebViews.
    if (phase !== "recording" || nativeAudio()) return;
    const buf = new Uint8Array(256);
    const timer = setInterval(() => {
      if (current.current !== "recording") return;
      const now = spent.current + performance.now() - anchor.current;
      setElapsed(Math.min(now, MAX));
      if (meter.current) {
        meter.current.getByteTimeDomainData(buf);
        setLevel(Math.min(1, Math.sqrt(buf.reduce((n, x) => n + (x - 128) ** 2, 0) / buf.length) / 24));
      }
      if (now >= MAX) stop();
    }, 90);
    return () => clearInterval(timer);
  }, [phase, stop]);

  useEffect(() => {
    function receive(e: NativeEvent) {
      if (e.kind === "notice") {
        notify(e.message ?? "操作完成");
        return;
      }
      if (e.kind === "speechEnd" || e.kind === "speechError") {
        window.dispatchEvent(new CustomEvent("speech-finished", { detail: e.message }));
        return;
      }
      if (session.current !== e.id) return;
      if (e.kind === "error") {
        reset(e.message || "录音失败，请检查权限");
        return;
      }
      if (e.kind === "progress" && current.current === "recording") {
        setElapsed(Math.min(MAX, e.duration ?? 0));
        setLevel(Math.min(1, (e.peak ?? 0) / 12000));
      }
      if (
        (e.kind === "start" && current.current === "requesting") ||
        (e.kind === "resumed" && current.current === "paused")
      )
        move("recording");
      if (e.kind === "paused" && current.current === "recording") {
        if (e.duration != null) setElapsed(Math.min(MAX, e.duration));
        move("paused");
        setLevel(0);
      }
      if (e.kind === "ready") {
        move("finishing");
        void readAndroid(e.id, e.bytes ?? 0)
          .then((blob) =>
            finish(e.id, { blob, nativeId: e.id, durationMs: Math.min(MAX, e.duration ?? 0) }),
          )
          .catch(() => {
            if (session.current === e.id) reset("无法读取录音，请重新打开应用恢复草稿");
          });
      }
    }
    window.practiceEvent = receive;
    function suspend() {
      if (current.current === "requesting") cancel();
      else if (current.current === "recording" || current.current === "paused") stop();
    }
    function hidden() {
      if (document.hidden && !nativeAudio()) suspend();
    }
    window.addEventListener("pagehide", suspend);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", suspend);
      document.removeEventListener("visibilitychange", hidden);
      delete window.practiceEvent;
      session.current = "";
      dispose();
    };
  }, [finish, reset, dispose, move, stop, cancel, notify]);

  return { phase, elapsed, level, error, start, stop, pause, cancel };
}
