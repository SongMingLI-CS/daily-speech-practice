export function TrendChart({ points }: { points: Array<{ date: string; score: number }> }) {
  if (!points.length) return null;
  const last = points[points.length - 1];
  if (points.length === 1)
    return (
      <section className="card side trend">
        <h3>文字覆盖率</h3>
        <p>
          {last.date}　{last.score}%
        </p>
        <p className="small muted">再完成一天云端评分，就能对照两天的结果。</p>
      </section>
    );
  const coords = points.map((point, index) => [
    18 + (index * 284) / (points.length - 1),
    100 - point.score * 0.85,
  ]);
  const line = coords
    .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`)
    .join(" ");
  return (
    <section className="card side trend">
      <div className="row apart">
        <h3>文字覆盖率</h3>
        <span className="chip">最近 {points[points.length - 1]?.score}%</span>
      </div>
      <p className="small muted">最近 {points.length} 个有评分的练习日，按日取平均值。</p>
      <svg
        viewBox="0 0 320 120"
        role="img"
        aria-label={points.map((p) => p.date + " " + p.score + "%").join("，")}
      >
        {[15, 57.5, 100].map((y) => (
          <path key={y} d={`M18 ${y}H302`} stroke="currentColor" opacity=".18" />
        ))}
        <path d={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
        {coords.map(([x, y], index) => (
          <circle key={index} cx={x} cy={y} r="3.5" fill="currentColor">
            <title>
              {points[index].date} · {points[index].score}%
            </title>
          </circle>
        ))}
        <text x="6" y="116" fontSize="11" fill="currentColor">
          {points[0].date.slice(5)}
        </text>
        <text x="314" y="116" textAnchor="end" fontSize="11" fill="currentColor">
          {points[points.length - 1]?.date.slice(5)}
        </text>
      </svg>
      <details>
        <summary>查看每日数值</summary>
        {points
          .slice()
          .reverse()
          .map((p) => (
            <div className="row apart small" key={p.date}>
              <span>{p.date}</span>
              <b>{p.score}%</b>
            </div>
          ))}
      </details>
    </section>
  );
}
