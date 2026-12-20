import { useId } from "react";

const icons = {
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3 M9 22h6",
  home: "m3 10 9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  book: "M12 6C9 4 6 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15",
  history: "M3 11a9 9 0 1 1 3 8 M3 5v6h6 M12 7v5l4 2",
  settings: "M4 7h5m4 0h7M4 17h10m4 0h2 M9 4v6 M15 14v6",
  user: "M8 8a4 4 0 1 1 8 0 4 4 0 0 1-8 0 M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1",
  calendar:
    "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2 M7 3v4 M17 3v4 M3 10h18 M8 14h1m3 0h1m3 0h1M8 17h1m3 0h1",
  clock: "M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0 M12 6v6l4 2",
  more: "m9 5 7 7-7 7",
  prev: "m15 5-7 7 7 7",
  down: "m5 9 7 7 7-7",
  up: "m5 15 7-7 7 7",
  close: "M6 6l12 12M18 6 6 18",
  play: "M7 4l13 8-13 8Z",
  pause: "M8 5v14 M16 5v14",
  stop: "M6 6h12v12H6Z",
  check: "m5 12 4 4L20 5",
  ok: "M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0 M8 12l3 3 5-6",
  speaker: "M3 9h4l5-4v14l-5-4H3ZM16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14",
  bulb: "M9 17c0-3-4-4-4-9a7 7 0 0 1 14 0c0 5-4 6-4 9ZM10 21h4 M10 10l2 2 2-2 M12 12v5",
  cloud: "M6 18h12a4 4 0 1 0 0-8 6.5 6.5 0 0 0-13-1 4.6 4.6 0 0 0 1 9Z",
  upload: "M6 17H5a4 4 0 0 1 0-8 7 7 0 0 1 14-1 5 5 0 0 1 0 10h-1 M12 22V11m-4 4 4-4 4 4",
  save: "M4 3h13l4 4v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1 M8 3v6h8V3 M8 21v-7h8v7",
  trash: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7m4-7v7",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  repeat: "M4 11a8 8 0 1 1 1 6 M4 4v7h7",
  info: "M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0 M12 11v5 M12 7v.1",
  headphones: "M3 15v-3a9 9 0 0 1 18 0v3 M3 14q0-2 2-2h2v8H5q-2 0-2-2ZM21 14q0-2-2-2h-2v8h2q2 0 2-2Z",
  wave: "M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4",
  target: "M20 10a8 8 0 1 1-6-6 M16 12a4 4 0 1 1-4-4 M12 12l6-6m0 0V3l3-1-1 4z",
  list: "M8 6h13M8 12h13M8 18h13 M3 6h.5M3 12h.5M3 18h.5",
  lines: "M4 6h16M4 12h16M4 18h10",
  one: "M2 6h3v12H2m20-12h-3v12h3 M8 12h8",
  fire: "M13 2c0 6-7 7-6 12-2-1-2-3-2-3s-4 11 7 11c8 0 11-9 5-14 0 2-1 3-2 4 1-5 0-8-2-10Z",
  pin: "M12 22S4 14 4 9a8 8 0 1 1 16 0c0 5-8 13-8 13ZM9 9a3 3 0 1 1 6 0 3 3 0 1 1-6 0",
  device: "M3 4h18v13H3ZM8 21h8m-4-4v4",
  phone: "M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1 M11 19h2",
  lock: "M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  star: "m12 2 3 7 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1Z",
  moon: "M21 13a9 9 0 0 1-10-11 10 10 0 1 0 10 11Z",
  pen: "m4 15 12-12 5 5L9 20l-6 1 1-6Zm9-9 5 5",
  next: "M4 12h16m-7-7 7 7-7 7",
  enlarge: "M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4",
  shrink: "M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  medal: "M6 9a6 6 0 1 1 12 0 6 6 0 1 1-12 0 M8 14l-2 8 6-4 6 4-2-8 M10 9l1 1 3-3",
  search: "M3 10a7 7 0 1 1 14 0 7 7 0 1 1-14 0m12 5 6 6",
};
export type Name = keyof typeof icons;
export function Icon({ name, size = 20 }: { name: Name; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === "play" || name === "stop" ? "currentColor" : "none"}
      aria-hidden="true"
      stroke="currentColor"
      strokeWidth={name === "pause" ? 3.4 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}

export function Brand() {
  const id = useId();
  return (
    <span className="brand">
      <svg width="40" height="40" viewBox="0 0 44 44" aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0.9" y2="1">
            <stop stopColor="#159385" />
            <stop offset="1" stopColor="#046256" />
          </linearGradient>
        </defs>
        <path
          d="M2 20Q2 2 22 2Q42 2 42 21Q42 39 23 39Q19 39 15 38L5 42L7 33Q2 29 2 20"
          fill={`url(#${id})`}
        />
        <path
          d="M11 19v5m5-10v14m6-18v21m6-15v10m5-7v4"
          fill="none"
          stroke="white"
          strokeWidth="3.25"
          strokeLinecap="round"
        />
        <circle cx="33" cy="11" r="3" fill="#ffba57" />
      </svg>
      每日口才打卡
    </span>
  );
}
