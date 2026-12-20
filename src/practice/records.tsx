import { LocalConflict } from "./storage";
import { useEffect, useState } from "react";
import { splitSentences } from "@/lib/speech-diff";
import { PracticeCalendar } from "@/components/practice-calendar";
import { AchievementsPanel } from "@/components/achievements-panel";
import { TrendChart } from "@/components/trend-chart";
import { api, assessment, RequestFailure, type History, type RemotePoint } from "./cloud";
import { type Clip, type StudioStore } from "./storage";
import { ButtonIcon, Choice, Notice, Player, Sheet, clock, pauseAll, shortDate, sizeText } from "./ui";
import { Icon } from "./icons";
import { Landscape } from "./landscape";
import { IncompleteList } from "./unfinished";
import { download } from "./record-bar";
import type { StreakStats } from "@/lib/streak";
import type { AssessmentStatusPayload, SpeechAssessment } from "@/types/assessment";

type Entry = { clip: Clip; remote?: never } | { clip?: never; remote: RemotePoint };
interface Props {
  today: string;
  days: Set<string>;
  stats: StreakStats;
  clips: Clip[];
  store: StudioStore;
  history: History | null;
  historyIssue: string;
  reloadHistory: (cursor?: string, day?: string) => Promise<void>;
  statusChanged: (id: number, status: AssessmentStatusPayload) => void;
  mode: "device" | "server";
  changeMode: (m: "device" | "server") => void;
  account: boolean;
  onReview: (clip: Clip) => void;
  changed: () => Promise<void>;
  go: () => void;
  onDeleted: (id: number) => void;
}
export function Records(props: Props) {
  const { today, days, stats, clips, history, mode, changeMode, account, reloadHistory } = props;
  const [selected, setSelected] = useState("");
  const [expanded, setExpanded] = useState<Entry | null>(null);
  const [limit, setLimit] = useState(15);
  const [query, setQuery] = useState("");
  const [fetching, setFetching] = useState(false);
  const [filter, setFilter] = useState("all");
  const active = mode === "device";
  function filterDay(day: string) {
    setSelected(day);
    setLimit(15);
    if (!active) void reloadHistory(undefined, day);
    if (window.innerWidth <= 930)
      document.querySelector(".record-list")?.scrollIntoView({ block: "start" });
  }
  const waitingForDay = !active && history?.selected !== selected;
  const entries: Entry[] = active
    ? clips.map((clip) => ({ clip }))
    : (history?.points ?? []).map((remote) => ({ remote }));
  const shown = entries.filter(({ clip, remote }) => {
    const date = clip?.day ?? remote!.date;
    const title = clip?.lesson.title ?? remote!.title;
    return (
      (!selected || date === selected) &&
      title.toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === "all" ||
        !active ||
        (filter === "draft"
          ? clip?.draft
          : filter === "part"
            ? clip?.sentence !== null
            : !clip?.draft && clip?.sentence === null))
    );
  });
  const trend =
    history?.days
      .filter((d) => d.score !== null)
      .slice(0, 14)
      .reverse()
      .map((d) => ({ score: d.score!, date: d.day })) ?? [];
  return (
    <>
      <div className="page-heading row apart history-title">
        <div>
          <h1>练习记录</h1>
          <p>
            累计 {stats.totalDays} 天　·　连续 {stats.current} 天　·　最长 {stats.best} 天
          </p>
        </div>
        {account && (
          <Choice
            label="记录位置"
            value={mode}
            onChange={(m) => {
              changeMode(m);
              setSelected("");
              setFilter("all");
              setLimit(15);
              setQuery("");
              if (m === "server" && history?.selected) void reloadHistory(undefined, "");
            }}
            options={[
              ["device", "本机"],
              ["server", "云端"],
            ]}
          />
        )}
      </div>
      <div className="layout">
        <section className="card record-list">
          {!active && history && !!history.unfinished?.length && (
            <IncompleteList
              items={history.unfinished}
              more={history.moreUnfinished}
              refresh={() => reloadHistory()}
              statusChanged={props.statusChanged}
              forget={props.onDeleted}
              store={props.store}
              changed={props.changed}
            />
          )}
          <div className="row apart list-head">
            <h2>{selected ? shortDate(selected) : active ? "本机录音" : "云端成绩"}</h2>
            <label className="search">
              <Icon name="search" size={17} />
              <input
                aria-label="按标题查找"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="查找标题"
              />
            </label>
          </div>
          {selected && (
            <button className="text-btn" onClick={() => filterDay("")}>
              清除日期筛选
              <Icon name="close" size={15} />
            </button>
          )}
          {active && account && (
            <p className="muted small">
              本机日历只计入已确认保存的整篇录音。提交后的成绩与日期请切到云端查看。
            </p>
          )}
          {active ? (
            <div className="row filter">
              <Choice
                label="录音类型"
                value={filter}
                onChange={setFilter}
                options={[
                  ["all", "全部"],
                  ["whole", "全文"],
                  ["part", "单句"],
                  ["draft", "草稿"],
                ]}
              />
            </div>
          ) : (
            <p className="muted small">
              按首次有效提交日归档，每篇展示最近一次成功结果。搜索范围为已加载记录。
            </p>
          )}
          {!active && props.historyIssue ? (
            <Notice text={props.historyIssue} retry={() => void reloadHistory()} />
          ) : !active && (!history || waitingForDay) ? (
            <p role="status">正在读取云端记录…</p>
          ) : !shown.length ? (
            <div className="empty">
              <Icon name="headphones" size={38} />
              <h3>{entries.length ? "没有匹配的录音" : "还没有练习记录"}</h3>
              <p>
                {entries.length
                  ? "换一个关键词或日期试试。"
                  : active
                    ? "录音结束后，草稿和已保存的练习都会出现在这里。"
                    : "整篇录音完成评分后，才会计入云端打卡。"}
              </p>
              {!entries.length && (
                <button className="primary" onClick={props.go}>
                  去练习
                  <Icon name="next" size={17} />
                </button>
              )}
            </div>
          ) : (
            shown.slice(0, limit).map((entry) => {
              const { clip, remote } = entry;
              const duration = clip?.durationMs ?? remote?.durationMs;
              const title = clip?.lesson.title ?? remote!.title;
              return (
                <button
                  key={clip?.id ?? remote!.exerciseId}
                  className="record-row"
                  onClick={() => setExpanded(entry)}
                >
                  <Landscape mini picture={clip?.lesson.picture ?? remote!.exerciseId % 4} />
                  <span className="grow">
                    <strong>{title}</strong>
                    <small>
                      {(clip?.day ?? remote!.date).replace(/-/g, ".")}
                      {" · "}
                      {duration ? clock(duration) : "时长未知"}
                      {clip && clip.sentence !== null ? " · 第 " + (clip.sentence + 1) + " 句" : ""}
                    </small>
                  </span>
                  {clip ? (
                    <span className={"chip " + (clip.draft ? "draft" : "")}>
                      {clip.draft
                        ? "草稿"
                        : clip.sentence !== null
                          ? "单句"
                          : clip.sent
                            ? "已提交"
                            : "已打卡"}
                    </span>
                  ) : (
                    <span className="chip">
                      {remote!.scoreVersion === "coverage-v2"
                        ? remote!.score + "%"
                        : "旧版 " + remote!.score}
                    </span>
                  )}
                  <Icon name="more" size={16} />
                </button>
              );
            })
          )}
          {!waitingForDay &&
            (shown.length > limit ? (
              <button className="soft load-more" onClick={() => setLimit(limit + 15)}>
                显示更多
              </button>
            ) : (
              !active &&
              history?.cursor && (
                <button
                  className="soft load-more"
                  disabled={fetching}
                  onClick={async () => {
                    setFetching(true);
                    try {
                      await reloadHistory(history.cursor!);
                    } finally {
                      setFetching(false);
                    }
                  }}
                >
                  {fetching ? "读取中…" : "加载更早的记录"}
                </button>
              )
            ))}
        </section>
        <aside className="stack">
          <PracticeCalendar today={today} days={days} selected={selected} choose={filterDay} />
          {!active && <TrendChart points={trend} />}
          <AchievementsPanel stats={stats} />
        </aside>
      </div>
      {expanded && <Detail {...props} item={expanded} close={() => setExpanded(null)} />}
    </>
  );
}

function Detail({
  item,
  close,
  store,
  changed,
  onReview,
  onDeleted,
  reloadHistory,
}: Props & { item: Entry; close: () => void }) {
  const { clip, remote } = item;
  const [result, setResult] = useState<SpeechAssessment | null>(null);
  const [version, setVersion] = useState("");
  const [alsoPending, setAlsoPending] = useState(false);
  const [take, setTake] = useState<{ clip: Clip; blob: Blob } | null>(null);
  const blob = take?.blob;
  const [issue, setIssue] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (clip) {
        const local = await store.take(clip);
        if (alive) {
          setTake(local);
          if (local.clip.durationMs !== clip.durationMs) await changed();
        }
      } else {
        const data = await assessment(remote.exerciseId);
        if (!data.effectiveResult) throw new Error("Missing result");
        if (alive) {
          setResult(data.effectiveResult);
          setVersion(data.deleteVersion ?? "");
          setAlsoPending(data.status !== "completed");
        }
      }
    };
    load().catch(() => {
      if (alive) setIssue("录音暂时无法读取，请稍后重新打开。");
    });
    return () => {
      alive = false;
    };
  }, [clip, remote, store, changed]);
  async function remove() {
    setPending(true);
    pauseAll();
    try {
      if (clip) {
        await store.remove(clip);
        await changed();
      } else {
        if (!version) throw new Error("Missing version");
        await api("progress/" + remote.exerciseId, "DELETE", undefined, { "If-Match": version });
        onDeleted(remote.exerciseId);
        try {
          await store.resetSubmission({ exerciseId: remote.exerciseId });
          await changed();
        } catch {
          setDeleting(false);
          setPending(false);
          setVersion("");
          setResult(null);
          setIssue("云端已删除。本机副本未能更新，请检查浏览器存储。");
          return;
        } finally {
          await reloadHistory();
        }
      }
      close();
    } catch (err) {
      if (err instanceof LocalConflict) {
        await changed();
        setDeleting(false);
      }
      setIssue(
        err instanceof RequestFailure || err instanceof LocalConflict
          ? err.message
          : "删除未完成，请稍后重试",
      );
      setPending(false);
    }
  }
  return (
    <Sheet
      title={clip?.lesson.title ?? remote!.title}
      close={() => {
        if (!pending) close();
      }}
    >
      <small>
        {clip?.day ?? remote!.date}　{clip ? sizeText(clip.bytes) + " · 本机录音" : "云端有效成绩"}
      </small>
      {take && clip && <Player source={take.blob} duration={take.clip.durationMs} />}
      {result && (
        <>
          {result.audioAvailable === false ? (
            <p className="muted small">这条旧记录没有可用录音。</p>
          ) : (
            <Player source={result.audioUrl} duration={result.durationMs} />
          )}
          <b>
            {result.scoreVersion === "coverage-v2"
              ? "文字覆盖率 " + result.overallScore + "%"
              : "旧版综合分 " + result.overallScore}
          </b>
          <p>{result.feedback}</p>
          <details>
            <summary>查看转写</summary>
            <p>{result.transcript}</p>
          </details>
        </>
      )}
      {clip && (
        <p className="excerpt">
          {clip.sentence === null
            ? clip.lesson.content
            : (splitSentences(clip.lesson.content)[clip.sentence]?.text ?? clip.lesson.content)}
        </p>
      )}
      <Notice text={issue} />
      {deleting ? (
        <>
          <p>
            {clip
              ? "将永久删除这份本机录音。已提交的云端成绩仍会保留。"
              : (alsoPending ? "还有一次未完成的评分。" : "") +
                "将移除该题的云端成绩、评分尝试与录音。本机副本会保留。"}
          </p>
          <div className="row end">
            <button className="soft" onClick={() => setDeleting(false)}>
              取消
            </button>
            <button className="danger" disabled={pending} onClick={remove}>
              确认删除
            </button>
          </div>
        </>
      ) : (
        <div className="row apart">
          <ButtonIcon
            name="trash"
            label="删除录音"
            disabled={!!remote && !version}
            onClick={() => setDeleting(true)}
          />
          <div className="row sheet-actions">
            {clip && blob && (
              <ButtonIcon
                name="download"
                label="下载录音"
                onClick={() => void download(clip, blob).catch(() => setIssue("下载失败，请重试"))}
              />
            )}
            {clip && (
              <button
                className="primary"
                onClick={() => {
                  pauseAll();
                  onReview(clip);
                }}
              >
                {clip.draft
                  ? "继续草稿"
                  : clip.lesson.id && clip.sentence === null
                    ? "回到练习"
                    : "再练一次"}
                <Icon name="next" size={17} />
              </button>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}
