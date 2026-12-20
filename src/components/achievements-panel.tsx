import { buildAchievements } from "@/lib/achievements";
import type { StreakStats } from "@/lib/streak";
import { Icon } from "@/practice/icons";

export function AchievementsPanel({ stats }: { stats: StreakStats }) {
  const list = buildAchievements(stats);
  return (
    <section className="card side badges">
      <div className="row apart">
        <h3>练习徽章</h3>
        <small>
          {list.filter((x) => x.unlocked).length} / {list.length}
        </small>
      </div>
      <div className="badge-grid">
        {list.map(({ def, unlocked, value }) => (
          <div key={def.id} className={unlocked ? "unlocked" : ""} title={def.description}>
            <span>
              <Icon name={unlocked ? "medal" : def.kind === "streak" ? "fire" : "star"} size={23} />
            </span>
            <b>{def.title}</b>
            <small>
              {unlocked
                ? "已达成"
                : (def.kind === "streak" ? "连续" : "累计") +
                  Math.min(value, def.target) +
                  "/" +
                  def.target}
            </small>
          </div>
        ))}
      </div>
    </section>
  );
}
