import { useEffect, useRef, useState } from "react";
import { PlaybackControls } from "./playback-controls";
import { nativeAudio, forEachAudioChunk } from "./bridge";
import { uid } from "./storage";
import { pauseAll } from "./playback";

type PlaybackEvent = {
  id: string;
  state: "playing" | "failed" | "unavailable" | "paused" | "ended" | "normalSpeed";
  position: number;
};

// WebView builds can lack an AAC decoder. Play our in-memory recordings
// through the Android media service. Never hand the WebView a path or URI.
export function NativePlayer({
  source,
  duration,
  name,
  onPlay,
}: {
  source: Blob;
  duration: number;
  name: string;
  onPlay?: () => void;
}) {
  const active = useRef("");
  const [ms, setMs] = useState(0),
    [speed, setSpeed] = useState(1);
  const [phase, setPhase] = useState<"stopped" | "loading" | "playing">("stopped");
  const [issue, setIssue] = useState("");
  useEffect(() => {
    function stop() {
      if (!active.current) return;
      nativeAudio()?.stopPlay(active.current);
      active.current = "";
      setPhase("stopped");
    }
    function receive(e: Event) {
      const { id, state, position } = (e as CustomEvent<PlaybackEvent>).detail;
      if (id !== active.current) return;
      if (state === "normalSpeed") {
        setSpeed(1);
        setIssue("系统不支持当前倍速，已切回原速。");
        return;
      }
      setMs(state === "ended" ? 0 : Math.min(duration, Math.max(position, 0)));
      if (state === "playing") {
        setPhase("playing");
        return;
      }
      active.current = "";
      setPhase("stopped");
      if (state === "failed") setIssue("系统无法播放此录音，仍可导出原文件。");
      if (state === "unavailable") setIssue("音频正在被占用，请稍后重试。");
    }
    window.addEventListener("stop-practice-audio", stop);
    window.addEventListener("practice-playback", receive);
    return () => {
      window.removeEventListener("stop-practice-audio", stop);
      window.removeEventListener("practice-playback", receive);
      if (active.current) nativeAudio()?.stopPlay(active.current);
      active.current = "";
    };
  }, [source, duration]);

  async function toggle() {
    const bridge = nativeAudio();
    if (!bridge) return;
    if (active.current) {
      bridge.stopPlay(active.current);
      active.current = "";
      setPhase("stopped");
      return;
    }
    pauseAll();
    setIssue("");
    onPlay?.();
    const id = uid();
    active.current = id;
    setPhase("loading");
    try {
      bridge.beginPlay(id, source.size);
      await forEachAudioChunk(source, (chunk) => {
        if (active.current !== id || !bridge.addPlayData(id, chunk)) throw new Error("CANCELED");
      });
      if (active.current === id) bridge.play(id, ms >= duration ? 0 : ms, speed);
    } catch {
      bridge.stopPlay(id);
      if (active.current === id) {
        active.current = "";
        setPhase("stopped");
        setIssue("读取录音失败，请重试。");
      }
    }
  }
  return (
    <div className="playbox">
      <PlaybackControls
        name={name}
        duration={duration}
        position={ms}
        rate={speed}
        active={phase !== "stopped"}
        loading={phase === "loading"}
        toggle={toggle}
        seek={(next) => {
          setMs(next);
          if (active.current) nativeAudio()?.changePlay(active.current, next, 0);
        }}
        changeRate={(next) => {
          setSpeed(next);
          if (active.current) nativeAudio()?.changePlay(active.current, -1, next);
        }}
      />
      {phase === "loading" && (
        <p className="small muted" role="status">
          正在准备回听…
        </p>
      )}
      {issue && (
        <p className="notice" role="alert">
          {issue}
        </p>
      )}
    </div>
  );
}
