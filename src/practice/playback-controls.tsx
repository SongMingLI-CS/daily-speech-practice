import { Icon } from "./icons";
import { clock } from "./playback";

type PlaybackProps = {
  name: string;
  active: boolean;
  loading?: boolean;
  duration: number;
  position: number;
  rate: number;
  toggle: () => void;
  seek: (ms: number) => void;
  changeRate: (next: number) => void;
};
export function PlaybackControls({
  name,
  active,
  loading = false,
  duration,
  position,
  rate,
  toggle,
  seek,
  changeRate,
}: PlaybackProps) {
  const label = loading ? "取消加载" : active ? "暂停" : "播放";
  return (
    <div className="row player">
      <button className="play" onClick={toggle} aria-label={label + name}>
        <Icon name={active ? "pause" : "play"} size={18} />
      </button>
      <span>{clock(position)}</span>
      <input
        type="range"
        aria-label="回听进度"
        aria-valuetext={clock(position) + " / " + clock(duration)}
        disabled={loading}
        min={0}
        max={Math.max(1, duration)}
        step={50}
        value={Math.min(duration, position)}
        onChange={(event) => seek(Number(event.target.value))}
      />
      <span>{clock(duration)}</span>
      <button
        className="rate"
        disabled={loading}
        aria-label="切换回听倍速"
        onClick={() => changeRate(rate === 1 ? 1.25 : rate === 1.25 ? 1.5 : rate === 1.5 ? 0.75 : 1)}
      >
        {rate}×
      </button>
    </div>
  );
}
