import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type Name } from "./icons";
import { NativePlayer } from "./native-player";
import { nativeAudio } from "./bridge";

import { PlaybackControls } from "./playback-controls";
import { pauseAll } from "./playback";
export { clock, pauseAll } from "./playback";
export function shortDate(day: string, week = false) {
  const d = new Date(day + "T12:00:00Z");
  return (
    `${d.getUTCMonth() + 1}月${d.getUTCDate()}日` +
    (week ? "  星期" + "日一二三四五六"[d.getUTCDay()] : "")
  );
}
export function sizeText(bytes: number) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.ceil(bytes / 1024) + " KB";
}
export function scrollHome() {
  document.querySelector(".workarea")?.scrollTo(0, 0);
  window.scrollTo(0, 0);
}
export function ButtonIcon({
  name,
  label,
  onClick,
  disabled = false,
  active = false,
}: {
  name: Name;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon-button" + (active ? " active" : "")}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={name} />
    </button>
  );
}

export function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const dismiss = useRef(close);
  useEffect(() => {
    dismiss.current = close;
  }, [close]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const before = document.body.style.overflow;
    const scroller = document.querySelector<HTMLElement>(".workarea");
    const previousScroll = scroller?.style.overflowY;
    if (scroller) scroller.style.overflowY = "hidden";
    document.body.style.overflow = "hidden";
    const native = typeof element.showModal === "function";
    const trigger = document.activeElement;
    const focusable = () =>
      Array.from(
        element.querySelectorAll<HTMLElement>(
          'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
        ),
      ).filter((el) => el.getClientRects().length > 0);
    function catchKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss.current();
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (i < 0 || (event.shiftKey ? i === 0 : i === items.length - 1)) {
        event.preventDefault();
        (items[event.shiftKey ? items.length - 1 : 0] ?? element).focus();
      }
    }
    if (native) element.showModal();
    else {
      // Safari before 15.4 and older embedded browsers have no showModal.
      element.setAttribute("open", "");
      element.classList.add("dialog-fallback");
      document.addEventListener("keydown", catchKey);
      (focusable()[0] ?? element).focus();
    }
    return () => {
      if (native) element.close();
      else {
        element.removeAttribute("open");
        element.classList.remove("dialog-fallback");
        document.removeEventListener("keydown", catchKey);
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
      }
      document.body.style.overflow = before;
      if (scroller) scroller.style.overflowY = previousScroll ?? "";
    };
  }, []);
  return (
    <dialog
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="sheet-inner">
        <div className="row apart">
          <h2>{title}</h2>
          <ButtonIcon name="close" label="关闭" onClick={close} />
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Notice({ text, retry }: { text: string; retry?: () => void }) {
  if (!text) return null;
  return (
    <div className="notice" role="alert">
      <Icon name="info" size={18} />
      <span>{text}</span>
      {retry && (
        <button className="text-btn" onClick={retry}>
          重试
        </button>
      )}
    </div>
  );
}

interface PlayerProps {
  source: Blob | string;
  duration: number;
  name?: string;
  onPlay?: () => void;
}
export function Player(props: PlayerProps) {
  if (nativeAudio() && typeof props.source !== "string")
    return <NativePlayer {...props} source={props.source} name={props.name ?? "录音"} />;
  return <WebPlayer {...props} />;
}
function WebPlayer({ source, duration, name = "录音", onPlay }: PlayerProps) {
  const el = useRef<HTMLAudioElement>(null);
  const [current, setCurrent] = useState(0),
    [playing, setPlaying] = useState(false);
  const [error, setError] = useState(""),
    [rate, setRate] = useState(1);
  useEffect(() => {
    const audio = el.current!;
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    audio.src = url;
    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      if (typeof source !== "string") URL.revokeObjectURL(url);
    };
  }, [source]);
  async function toggle() {
    const audio = el.current!;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    pauseAll();
    setError("");
    onPlay?.();
    try {
      audio.playbackRate = rate;
      await audio.play();
    } catch {
      setError("无法播放这段录音，请检查格式或网络后重试。");
    }
  }
  return (
    <div className="playbox">
      <audio
        ref={el}
        preload={typeof source === "string" ? "none" : "metadata"}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime * 1000)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
      />
      <PlaybackControls
        name={name}
        duration={duration}
        position={current}
        rate={rate}
        active={playing}
        toggle={toggle}
        seek={(ms) => {
          try {
            el.current!.currentTime = ms / 1000;
            setCurrent(ms);
          } catch {
            setError("当前文件暂不支持拖动");
          }
        }}
        changeRate={(next) => {
          try {
            el.current!.playbackRate = next;
            setRate(next);
          } catch {
            setError("当前系统不支持此倍速。");
          }
        }}
      />
      <Notice text={error} />
    </div>
  );
}

export function Choice<T extends string | number>({
  options,
  value,
  onChange,
  label,
  disabled = false,
}: {
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (next: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          type="button"
          key={v}
          disabled={disabled}
          aria-pressed={v === value}
          onClick={() => {
            if (v !== value) onChange(v);
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function Tally({ done, total }: { done: number; total: number }) {
  return (
    <span className="tally" aria-label={`已完成 ${done} 篇，共 ${total} 篇`}>
      <svg height="68" width="68" viewBox="0 0 68 68" aria-hidden="true">
        <circle
          cx="34"
          cy="34"
          r="29"
          fill="none"
          stroke="currentColor"
          opacity=".14"
          strokeWidth="6"
        />
        <circle
          cx="34"
          cy="34"
          r="29"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="6"
          transform="rotate(-90 34 34)"
          pathLength={100}
          strokeDasharray={`${done ? (100 * done) / total : 0} 100`}
        />
      </svg>
      <span>
        {done}
        <small> / {total}</small>
      </span>
    </span>
  );
}
