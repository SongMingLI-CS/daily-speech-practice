import { addDaysToDateKey, type StreakStats } from "@/lib/streak";
import { Icon } from "@/practice/icons";

export function StreakSummary({
  stats,
  today,
  days,
  show,
}: {
  stats: StreakStats;
  today: string;
  days: Set<string>;
  show: () => void;
}) {
  const weekStart = addDaysToDateKey(today, -((new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7));
  return (
    <section className="card side streak">
      <div className="row apart">
        <h3>
          <Icon name="fire" size={20} />
          连续打卡 <em>{stats.current}</em> 天
        </h3>
        <button className="text-btn" onClick={show}>
          日历
          <Icon name="more" size={15} />
        </button>
      </div>
      <div className="week">
        {"一二三四五六日".split("").map((x, i) => {
          const d = addDaysToDateKey(weekStart, i);
          return (
            <div
              key={d}
              className={(days.has(d) ? "done " : "") + (d === today ? "today" : "")}
              title={d}
            >
              <small>{d === today ? "今天" : x}</small>
              <span>{days.has(d) ? <Icon name="check" size={16} /> : Number(d.slice(-2))}</span>
            </div>
          );
        })}
      </div>
      <div className="muted small total">
        累计打卡 <b>{stats.totalDays}</b> 天 <i /> 最长连续 <b>{stats.best}</b> 天
      </div>
    </section>
  );
}
