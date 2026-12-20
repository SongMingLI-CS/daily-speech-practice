import { useState } from "react";
import { ButtonIcon } from "@/practice/ui";

export function PracticeCalendar({
  today,
  days,
  selected,
  choose,
}: {
  today: string;
  days: Set<string>;
  selected: string;
  choose: (day: string) => void;
}) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [y, m] = month.split("-").map(Number);
  const previous = (n: number) => new Date(Date.UTC(y, m - 1 + n, 1, 12)).toISOString().slice(0, 7);
  const start = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const count = Array.from(days).filter((day) => day.startsWith(month)).length;
  return (
    <section className="card side calendar">
      <div className="row apart">
        <h3>
          {y} 年 {m} 月
        </h3>
        <div className="row tight">
          <ButtonIcon
            name="prev"
            label="上个月"
            onClick={() => {
              setMonth(previous(-1));
              choose("");
            }}
          />
          <ButtonIcon
            name="more"
            label="下个月"
            disabled={month >= today.slice(0, 7)}
            onClick={() => {
              setMonth(previous(1));
              choose("");
            }}
          />
        </div>
      </div>
      <div className="month-grid">
        {"一二三四五六日".split("").map((x) => (
          <small key={x}>{x}</small>
        ))}
        {Array.from({ length: start }, (_, i) => (
          <span key={"f" + i} />
        ))}
        {Array.from({ length }, (_, i) => {
          const key = month + "-" + String(i + 1).padStart(2, "0");
          const done = days.has(key);
          return (
            <button
              key={key}
              className={
                (done ? "done " : "") +
                (key === today ? "today " : "") +
                (selected === key ? "chosen" : "")
              }
              disabled={!done}
              aria-label={key + (done ? " 已打卡" : " 未打卡")}
              aria-pressed={selected === key}
              onClick={() => choose(selected === key ? "" : key)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <div className="row apart">
        <span className="muted small">
          本月已打卡 <b>{count}</b> 天
        </span>
        <button
          className="text-btn"
          onClick={() => {
            choose("");
            setMonth(today.slice(0, 7));
          }}
        >
          回到今天
        </button>
      </div>
    </section>
  );
}
