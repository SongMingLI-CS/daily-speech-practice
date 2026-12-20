import { useId } from "react";

// The same panorama is composed as a full cover or a tight thumbnail.
const palettes = [
  [
    "#f7edda",
    "#ffdda8",
    "#f8a953",
    "#f5ab6d",
    "#cd987c",
    "#829995",
    "#427f76",
    "#185b56",
    "#103e40",
    "#8cbdac",
  ],
  [
    "#e3f1ee",
    "#c4e4db",
    "#ffc575",
    "#89c9c4",
    "#77babc",
    "#58939b",
    "#397f84",
    "#155664",
    "#143f4e",
    "#86c5c7",
  ],
  [
    "#f7eadf",
    "#f9ccb4",
    "#fa875e",
    "#e9ab91",
    "#c18778",
    "#9b7278",
    "#846472",
    "#664956",
    "#402d45",
    "#cca693",
  ],
  [
    "#e8edf4",
    "#cedaed",
    "#f5af74",
    "#b0c1df",
    "#92a8c4",
    "#738ab0",
    "#526e8c",
    "#364f70",
    "#193451",
    "#a3bacf",
  ],
];

function Pines({ x, y, h, color }: { x: number; y: number; h: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${h / 100})`} fill={color}>
      <path d="M-2 0v-20l-24 2 13-10-10 1 12-13-8 1 11-12-8 1 10-11-7 1 8-12-5 1 7-12-4 1 7-18 6 18-3-1 7 12-4-1 7 12-6-1 9 11-7-1 10 12-8-1 12 13-10-1 13 10-24-2V0Z" />
    </g>
  );
}
export function Landscape({ picture = 0, mini = false }: { picture?: number; mini?: boolean }) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const [paper, sky, sun, mist, far, mid, hill, near, ink, water] = palettes[picture % 4];
  const grad = (s: string) => `url(#${id}${s})`;
  const trees = (x: number, n: number, w: number, y: number, h: number, slope: number, color: string) =>
    Array.from({ length: n }, (_, i) => {
      const p = ((i * 37) % 101) / 101;
      return (
        <Pines
          key={i}
          x={x + ((i + p) * w) / n}
          y={y + (slope * i) / n}
          h={h * (0.33 + (0.67 * ((i * 17 + 5) % 29)) / 29)}
          color={color}
        />
      );
    });
  return (
    <svg
      className={mini ? "mini-art" : "panorama"}
      viewBox={mini ? "455 2 315 230" : "0 0 800 224"}
      preserveAspectRatio={mini ? "xMidYMid slice" : "xMaxYMid slice"}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id + "sky"} x2="0" y2="1">
          <stop stopColor={sky} />
          <stop offset=".63" stopColor={paper} />
          <stop offset="1" stopColor={mist} />
        </linearGradient>
        <linearGradient id={id + "river"} x2="0" y2="1">
          <stop stopColor={paper} />
          <stop offset=".9" stopColor={water} />
        </linearGradient>
        <linearGradient id={id + "fade"} x2="1" y2="0">
          <stop offset=".03" stopColor={paper} />
          <stop offset=".30" stopColor={paper} stopOpacity=".94" />
          <stop offset=".51" stopColor={paper} stopOpacity=".42" />
          <stop offset=".72" stopColor={paper} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id + "sun"} x2="0" y2="1">
          <stop stopColor={sun} />
          <stop offset="1" stopColor={sky} />
        </linearGradient>
        <path id={id + "bird"} d="M0 0q6-3 10 2 2-5 9-5Q13-2 11 5 7 0 0 0Z" />
      </defs>
      <path d="M0 0H800V224H0Z" fill={grad("sky")} />
      <circle cx="576" cy="79" r="58" fill={paper} opacity=".25" />
      <circle cx="576" cy="79" r="42" fill={grad("sun")} />
      <g fill={paper} opacity=".8">
        <path d="M400 54q30-2 42-7 19-4 32 4l43 3Zm170 17q22-3 36-8 30-3 45 4l49 3Zm-70 12 45-5 15 2 30 3Z" />
      </g>
      <g fill={ink}>
        <use href={`#${id}bird`} transform="translate(430 44) rotate(5) scale(.85)" />
        <use href={`#${id}bird`} transform="translate(456 35) rotate(-5) scale(1.1)" />
        <use href={`#${id}bird`} transform="translate(482 50) rotate(-7) scale(.65)" />
      </g>
      <path
        fill={mist}
        opacity=".55"
        d="M0 117 305 95 359 108 405 92 432 94 467 80 477 82 506 66 520 74 545 80 561 95 587 99 610 87 635 93 742 44 800 81V160H0Z"
      />
      <path
        fill={far}
        opacity=".65"
        d="M227 155 352 87 370 85 413 100 421 98 438 102 459 110 471 108 511 93 543 99 598 126 626 112 676 69 695 70 730 50 743 48 800 18V159Z"
      />
      <path
        fill={mid}
        opacity=".84"
        d="m800 53-64 27-21 2-33 16-21 1-50 28-12-2-28 12-32-19-30-4-24-12-37-7-40-22-20 5-25-12-109 57-5 37h551Z"
      />
      <path
        fill={hill}
        d="M800 88Q753 80 726 92T672 118L634 133L612 137L589 150H800ZM195 153V72L332 76L380 91L440 112L472 115L534 140L559 152Z"
      />
      {trees(652, 46, 150, 132, 32, -43, hill)}
      {trees(327, 51, 155, 88, 25, 40, hill)}
      <path fill={grad("river")} d="M0 149H800V224H0Z" />
      <path
        fill={sun}
        opacity=".5"
        d="M543 153h59l-44 5 37 3-29 3 27 3-45 3 33 2-18 4 23 2-44 2 30 5-45 2 63 1-17 3 49 3-83 6 46-6-30-5-21-6 24-5-10-3 13-6-14-5 14-6Z"
      />
      <path fill={near} d="M800 99Q748 104 724 123L676 142L651 145L619 157L800 161Z" />
      {trees(676, 28, 129, 146, 42, -42, near)}
      <path fill={near} d="M180 90Q341 108 393 132L418 139L435 148L481 155L504 161H180Z" />
      {trees(324, 34, 102, 127, 51, 22, near)}
      <path
        d="M492 168h-67m74 8h29m-117 5h64m148-13h52m-71 14h89m-170 26h83m-109 4h38m-64-16h61m66-4h60m-102-32h40"
        stroke={paper}
        strokeWidth="1.7"
        opacity=".8"
        strokeLinecap="round"
      />
      {picture % 4 === 1 ? (
        <g fill={ink}>
          <path d="M593 181h50l-9 6h-34ZM608 178v-44l-14 44ZM612 178v-51l25 51Z" />
        </g>
      ) : (
        <g fill={ink}>
          <path d="M519 181q28 4 54 0l-10 6h-33Z" />
          <circle cx="546" cy="172" r="3" />
          <path d="M541 182q5-16 10 0Zm-9-10 31 18-2 1Z" />
        </g>
      )}
      <path
        fill={ink}
        d="M800 142Q736 156 720 170L704 188L669 191L638 203L555 224H800ZM110 175Q312 146 378 179L421 196L459 212L525 224H110Z"
      />
      {trees(692, 19, 127, 195, 115, -50, ink)}
      {trees(770, 3, 46, 178, 186, -2, ink)}
      {trees(264, 20, 135, 165, 80, 33, ink)}
      <Pines x={748} y={185} h={126} color={ink} />
      <Pines x={795} y={193} h={181} color={ink} />
      {!mini && <path fill={grad("fade")} d="M0 0H800V224H0Z" />}
    </svg>
  );
}
