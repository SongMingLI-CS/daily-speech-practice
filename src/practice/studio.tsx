"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExerciseCard } from "@/components/exercise-card";
import { StreakSummary } from "@/components/streak-summary";
import { formatDateKey, resolveTimeZone } from "@/lib/date";
import { buildStreakStats } from "@/lib/streak";
import type { AssessmentStatusPayload } from "@/types/assessment";
import { Brand, Icon, type Name } from "./icons";
import { Choice, Notice, Sheet, Tally, pauseAll, scrollHome, shortDate } from "./ui";
import { Landscape } from "./landscape";
import { lessonLength, lessonsFor, type Lesson, type Section } from "./library";
import { DEFAULTS, StudioStore, type Preferences, type Clip } from "./storage";
import { api, assessment, serverLessons, RequestFailure, type Account, type History } from "./cloud";
import { pollDelay } from "./polling";
import { appendHistory, type HistoryPage } from "./history";
import { Records } from "./records";
import { Settings } from "./settings";
import { nativeAudio, readAndroid } from "./bridge";

const navigation: [Section, string, Name][] = [
  ["today", "今日练习", "book"],
  ["records", "练习记录", "history"],
  ["settings", "偏好设置", "settings"],
];
interface Props {
  initial?: Section;
  account?: Account | null;
  loginEnabled?: boolean;
  logout?: () => Promise<void>;
}
function message(err: unknown, fallback: string) {
  return err instanceof RequestFailure ? err.message : fallback;
}
function themeMode(prefs: Preferences) {
  return prefs.theme === "system"
    ? matchMedia("(prefers-color-scheme: dark)").matches
    : prefs.theme === "dark";
}

function Plan({
  items,
  done,
  current,
  onSelect,
  settings,
  busy,
}: {
  items: Lesson[];
  done: Set<string>;
  current: string;
  onSelect: (lesson: Lesson) => void;
  settings: () => void;
  busy: boolean;
}) {
  const progress = items.filter((x) => done.has(x.uid)).length;
  return (
    <section className="card plan">
      <div className="row apart plan-summary">
        <div>
          <h3>今日计划</h3>
          <button className="text-btn muted" disabled={busy} onClick={settings}>
            每日 {items.length} 篇 <Icon name="pen" size={14} />
          </button>
        </div>
        <Tally done={progress} total={items.length} />
      </div>
      <div className="items">
        {items.map((lesson) => (
          <button
            key={lesson.uid}
            className={"lesson-row" + (current === lesson.uid ? " selected" : "")}
            disabled={busy}
            aria-current={current === lesson.uid ? "step" : undefined}
            onClick={() => onSelect(lesson)}
          >
            <Landscape picture={lesson.picture} mini />
            <span className="grow">
              <b>{lesson.title}</b>
              <small>
                {lesson.category} · 约 {lessonLength(lesson).seconds} 秒
              </small>
            </span>
            {done.has(lesson.uid) ? (
              <span className="completed" aria-label="已打卡">
                <Icon name="ok" size={21} />
              </span>
            ) : current === lesson.uid ? (
              <Icon name="wave" size={21} />
            ) : (
              <span className="empty-dot" />
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

export function Studio({ initial = "today", account = null, loginEnabled = false, logout }: Props) {
  const [section, setSection] = useState(initial);
  const [prefs, setPrefs] = useState<Preferences>(DEFAULTS);
  const [saving, setSaving] = useState(false),
    [ready, setReady] = useState(false),
    [canEdit, setCanEdit] = useState(false);
  const [mode, setMode] = useState<"device" | "server">("device");
  const [clips, setClips] = useState<Clip[]>([]);
  const [today, setToday] = useState("");
  const [items, setItems] = useState<Lesson[]>([]);
  const [chosen, setChosen] = useState<Lesson | null>(null);
  const [sentence, setSentence] = useState<number | null>(null);
  const [restore, setRestore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [focused, setFocused] = useState(false),
    [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState(""),
    [issue, setIssue] = useState(""),
    [historyIssue, setHistoryIssue] = useState("");
  const [history, setHistory] = useState<History | null>(null);
  const [states, setStates] = useState<Record<number, AssessmentStatusPayload>>({});
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const dayOffset = useRef(0);
  const revision = useRef(0),
    historyRun = useRef(0),
    persisting = useRef(false);
  const interval = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scope = account?.id ?? "device";
  const store = useMemo(() => new StudioStore(scope), [scope]);
  const notify = useCallback((text: string) => {
    setToast(text);
    if (interval.current) clearTimeout(interval.current);
    interval.current = setTimeout(() => setToast(""), 3300);
  }, []);
  const changed = useCallback(async () => {
    try {
      setClips(await store.list());
    } catch {
      setIssue("无法读取本机记录，请检查浏览器存储权限。");
    }
  }, [store]);
  const requestedDay = useRef("");
  const reloadHistory = useCallback(
    async (cursor?: string, day = requestedDay.current) => {
      requestedDay.current = day;
      if (!account) return;
      const run = ++historyRun.current;
      try {
        const query = new URLSearchParams();
        if (day) query.set("day", day);
        if (cursor) {
          query.set("cursor", cursor);
          query.set("view", "page");
          const page = await api<HistoryPage>("progress/history?" + query.toString());
          if (run !== historyRun.current) return;
          setHistory((old) => appendHistory(old, page, cursor));
        } else {
          const result = await api<History>("progress/history?" + query.toString());
          if (run !== historyRun.current) return;
          setHistory(result);
        }
        setHistoryIssue("");
      } catch (err) {
        if (run === historyRun.current) setHistoryIssue(message(err, "无法获取云端记录"));
      }
    },
    [account],
  );

  const updateStatus = useCallback(
    (id: number, status: AssessmentStatusPayload) => {
      setStates((old) => {
        const prev = old[id];
        if (
          prev &&
          ((prev.revision ?? 0) > (status.revision ?? 0) ||
            (prev.revision === status.revision &&
              (prev.attempts > status.attempts ||
                (prev.status === "completed" && status.status !== "completed"))))
        )
          return old;
        return { ...old, [id]: status };
      });
      if (status.status === "completed" || status.status === "failed") void reloadHistory();
    },
    [reloadHistory],
  );

  useEffect(() => {
    let active = true;
    async function load() {
      let saved: Preferences = {
        ...DEFAULTS,
        timeZone: resolveTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone),
      };
      let problem = "",
        editable = true;
      try {
        saved = await store.prefs();
      } catch {
        problem = "本机存储暂不可用，请检查隐私模式或存储权限。";
      }
      if (account) {
        try {
          const { defaultLanguage, dailyCount, timeZone, revision } =
            await api<Preferences>("settings");
          saved = {
            ...saved,
            defaultLanguage,
            dailyCount,
            timeZone: resolveTimeZone(timeZone),
            revision,
          };
          if (timeZone !== saved.timeZone)
            problem = "当前设备不支持账号时区，本机暂用上海时间。云端打卡日期以账号设置为准。";
        } catch (err) {
          problem = message(err, "偏好暂不可用，保留本机设置");
          editable = false;
        }
      }
      if (!active) return;
      setPrefs(saved);
      setCanEdit(editable);
      setToday(formatDateKey(new Date(), saved.timeZone));
      setIssue(problem);
      await changed();
      if (!active) return;
      setReady(true);
      if (account && active) void reloadHistory();
    }
    void load();
    return () => {
      active = false;
      if (interval.current) clearTimeout(interval.current);
    };
  }, [store, account, reloadHistory, changed, refresh]);

  useEffect(() => {
    if (!ready) return;
    const event = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = themeMode(prefs);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", dark ? "#142524" : "#f6f8f5");
      nativeAudio()?.setDark(dark);
    };
    apply();
    event.addEventListener?.("change", apply);
    return () => event.removeEventListener?.("change", apply);
  }, [ready, prefs]);

  const { defaultLanguage, dailyCount, timeZone } = prefs;
  useEffect(() => {
    if (!ready || !today) return;
    const run = ++revision.current;
    const local = lessonsFor(today, defaultLanguage, dailyCount);
    async function load() {
      let plan = local;
      if (account && canEdit) {
        setLoading(true);
        try {
          const result = await serverLessons({ ...DEFAULTS, dailyCount, defaultLanguage, timeZone });
          if (run !== revision.current) return;
          if (result.date !== today) {
            dayOffset.current =
              Date.parse(result.date) - Date.parse(formatDateKey(new Date(), timeZone));
            setToday(result.date);
            setLoading(false);
            return;
          }
          plan = result.items.length ? result.items : local;
          const snapshots = await Promise.allSettled(
            result.known.map(async (id) => [id, await assessment(id)] as const),
          );
          if (run !== revision.current) return;
          setStates((old) => {
            const next = { ...old };
            snapshots.forEach((entry) => {
              if (entry.status === "fulfilled") {
                const [id, state] = entry.value;
                next[id] = state;
              }
            });
            return next;
          });
          if (snapshots.some((s) => s.status === "rejected"))
            setIssue("有云端评分尚未读取，请刷新重试。");
        } catch (err) {
          if (run === revision.current) setIssue(message(err, "云端不可用") + "，当前可用本机材料。");
        }
      }
      if (run !== revision.current) return;
      setItems(plan);
      setChosen(null);
      setRestore(null);
      setSentence(null);
      setLoading(false);
    }
    void load();
    return () => {
      revision.current = run + 1;
    };
  }, [account, today, defaultLanguage, dailyCount, timeZone, ready, canEdit, refresh]);

  useEffect(() => {
    if (!ready || busy) return;
    function checkDay() {
      if (document.hidden) return;
      const date = formatDateKey(new Date(Date.now() + dayOffset.current), timeZone);
      if (date !== today) {
        setToday(date);
        notify("新的一天，练习计划已更新");
      }
    }
    const id = setInterval(checkDay, 30000);
    document.addEventListener("visibilitychange", checkDay);
    window.addEventListener("focus", checkDay);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", checkDay);
      window.removeEventListener("focus", checkDay);
    };
  }, [today, timeZone, busy, ready, notify]);

  const pending = Object.entries(states)
    .filter(([, x]) => x.status === "pending" || x.status === "processing")
    .map(([id]) => id)
    .join(",");
  useEffect(() => {
    if (!pending) return;
    const ids = pending.split(",").map(Number);
    let live = true,
      timer: ReturnType<typeof setTimeout>,
      errors = 0;
    async function poll() {
      if (!live) return;
      let wait = 0;
      if (!document.hidden) {
        let failed = false;
        for (const id of ids) {
          if (!live) return;
          if (document.hidden) break;
          try {
            const state = await assessment(id);
            if (!live) return;
            updateStatus(id, state);
            wait = Math.max(wait, state.retryAfterMs ?? 0);
          } catch (err) {
            if (!live) return;
            if (err instanceof RequestFailure && err.code === "NOT_FOUND") {
              setStates((old) => {
                if (old[id]?.status !== "pending" && old[id]?.status !== "processing") return old;
                const next = { ...old };
                delete next[id];
                return next;
              });
              void reloadHistory();
            } else {
              failed = true;
              if (err instanceof RequestFailure && err.code === "UNAUTHORIZED") {
                setIssue(err.message);
                return;
              }
              if (err instanceof RequestFailure && err.retryAfterMs > 0) {
                wait = Math.max(wait, err.retryAfterMs);
                if (!errors) notify("评分查询暂时受限，稍后将自动刷新");
                break;
              }
            }
          }
        }
        errors = failed ? errors + 1 : 0;
        if (errors === 2) notify("评分状态暂时无法刷新，可稍后到云端记录查看");
      }
      if (live) timer = setTimeout(poll, pollDelay(ids.length, errors, wait));
    }
    timer = setTimeout(poll, 2000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pending, updateStatus, notify, reloadHistory]);

  useEffect(() => {
    if (!nativeAudio()) return;
    const notice = (e: Event) => notify((e as CustomEvent).detail || "操作完成");
    window.addEventListener("practice-notice", notice);
    return () => window.removeEventListener("practice-notice", notice);
  }, [notify]);

  useEffect(() => {
    if (!ready || !nativeAudio()) return;
    function recovered(event: Event) {
      const { id, bytes, duration, savedAt } = (event as CustomEvent).detail;
      void (async () => {
        const raw = nativeAudio()?.context(id);
        if (!raw) throw new Error("NO_RECORDING_CONTEXT");
        const { lesson, sentence, zone } = JSON.parse(raw);
        if (!lesson?.uid || !lesson?.title || typeof lesson.content !== "string")
          throw new Error("INVALID_RECORDING_CONTEXT");
        const existing = await store.list();
        if (!existing.some((clip) => clip.id === id)) {
          const blob = await readAndroid(id, bytes);
          const at = Number.isSafeInteger(savedAt) && savedAt > 0 ? savedAt : Date.now();
          await store.save(
            {
              id,
              lesson,
              sentence,
              day: formatDateKey(new Date(at), zone),
              savedAt: at,
              durationMs: duration,
              draft: true,
              mediaType: blob.type,
              bytes: blob.size,
            },
            blob,
          );
          notify("已恢复中断录音，请在记录中回听草稿");
          await changed();
        }
        nativeAudio()?.release(id);
      })().catch(() => setIssue("录音恢复失败，请留出存储空间后重新启动。"));
    }
    window.addEventListener("restore-practice", recovered);
    nativeAudio()?.restore();
    return () => window.removeEventListener("restore-practice", recovered);
  }, [ready, changed, store, notify]);

  async function change(delta: Partial<Preferences>) {
    if (persisting.current || busy) return;
    persisting.current = true;
    setSaving(true);
    const next = { ...prefs, ...delta };
    try {
      if (account && (delta.defaultLanguage || delta.dailyCount || delta.timeZone)) {
        if (!canEdit) throw new RequestFailure("UNAVAILABLE", "尚未读取账号偏好，请先刷新");
        const remote = await api<Preferences>("settings", "PATCH", {
          ...delta,
          revision: prefs.revision,
        });
        next.revision = remote.revision;
      }
      try {
        await store.setPrefs(next);
      } catch (err) {
        if (!account || next.revision === prefs.revision) throw err;
        // The server has already accepted the write. Keep its revision even
        // when the device cache cannot commit, so the next patch can succeed.
        if (next.timeZone !== prefs.timeZone) {
          dayOffset.current = 0;
          setToday(formatDateKey(new Date(), next.timeZone));
        }
        setPrefs(next);
        setIssue("账号偏好已保存，本机缓存写入失败。请检查设备存储空间。");
        return;
      }
      if (next.timeZone !== prefs.timeZone) {
        dayOffset.current = 0;
        setToday(formatDateKey(new Date(), next.timeZone));
      }
      setPrefs(next);
      if (canEdit) setIssue("");
    } catch (err) {
      setIssue(message(err, "设置没有保存，请检查本机存储后重试。"));
    } finally {
      persisting.current = false;
      setSaving(false);
    }
  }

  const go = useCallback(
    (s: Section, write = true) => {
      if (busy) {
        notify("请先结束录音或等待保存完成");
        return;
      }
      pauseAll();
      setFocused(false);
      setSection(s);
      setDrawer(false);
      if (write && s !== section) {
        if (location.protocol === "file:" || nativeAudio())
          window.history.replaceState({}, "", "#" + s);
        else if (document.documentElement.dataset.practicePwa)
          window.history.pushState({ section: s }, "", "#" + s);
        else window.history.pushState({ section: s }, "", s === "today" ? "/" : "/" + s);
      }
      if (s === "records") void changed();
      if (s === "records" && account)
        void reloadHistory(undefined, s === section ? requestedDay.current : "");
      if (s !== "records") requestedDay.current = "";
      setToast("");
      scrollHome();
    },
    [busy, notify, section, reloadHistory, account, changed],
  );

  useEffect(() => {
    window.onPracticeBack = () => {
      const dialog = document.querySelector("dialog[open]") as HTMLDialogElement | null;
      if (dialog) {
        dialog.querySelector<HTMLButtonElement>('[aria-label="关闭"]')?.click();
        return true;
      }
      if (focused) {
        setFocused(false);
        return true;
      }
      if (busy) {
        notify("结束录音后再退出，避免丢失录音");
        return true;
      }
      if (section !== "today") {
        go("today");
        return true;
      }
      return false;
    };
    function pop() {
      const next =
        navigation.find(([s]) => location.pathname === "/" + s || location.hash === "#" + s)?.[0] ??
        "today";
      if (busy)
        window.history.pushState(
          {},
          "",
          location.protocol === "file:" || nativeAudio() || document.documentElement.dataset.practicePwa
            ? "#" + section
            : section === "today"
              ? "/"
              : "/" + section,
        );
      else go(next, false);
    }
    window.addEventListener("popstate", pop);
    return () => {
      delete window.onPracticeBack;
      window.removeEventListener("popstate", pop);
    };
  }, [busy, section, focused, go, notify]);

  const selected = chosen ?? items[0];
  const valid = clips.filter((c) => !c.draft && !c.submittedOnly && c.sentence === null);
  const done = new Set(valid.filter((x) => x.day === today).map((x) => x.lesson.uid));
  items.forEach((item) => {
    if (item.id && states[item.id]?.effectiveResult?.practiceDay === today) done.add(item.uid);
  });
  const localDays = new Set(valid.map((x) => x.day));
  const serverDays = new Set(history?.days.map((x) => x.day) ?? []);
  const days =
    section === "records"
      ? mode === "device"
        ? localDays
        : serverDays
      : new Set([...localDays, ...serverDays]);
  const stats = buildStreakStats(days, today || "2000-01-01");
  const step = items.findIndex((x) => x.uid === selected?.uid);
  const remaining = items.find((x) => !done.has(x.uid) && x.uid !== selected?.uid);
  const draft = clips.find(
    (c) =>
      c.lesson.uid === selected?.uid &&
      c.sentence === sentence &&
      (restore ? restore === c.id : c.draft),
  );
  function select(lesson: Lesson, clip?: Clip) {
    if (busy) return;
    setToast("");
    pauseAll();
    setChosen(lesson);
    setSentence(clip?.sentence ?? null);
    setRestore(clip?.id ?? null);
    setDrawer(false);
    if (lesson.id && account) {
      const id = lesson.id;
      const snapshot = states[id];
      void assessment(id)
        .then((s) => updateStatus(id, s))
        .catch((err) => {
          if (err instanceof RequestFailure && err.code === "NOT_FOUND") {
            setStates((old) => {
              if (old[id] !== snapshot) return old;
              const next = { ...old };
              delete next[id];
              return next;
            });
          } else setIssue(message(err, "暂时无法刷新云端录音，可稍后重试。"));
        });
    }
    scrollHome();
  }
  const plan = (
    <Plan
      items={items}
      done={done}
      current={selected?.uid ?? ""}
      onSelect={(l) => select(l)}
      settings={() => go("settings")}
      busy={busy || loading}
    />
  );
  const nav = (
    <nav className="nav" aria-label="主导航">
      {navigation.map(([s, label, icon]) => (
        <button
          key={s}
          aria-current={section === s ? "page" : undefined}
          disabled={!ready || busy}
          onClick={() => go(s)}
        >
          <Icon name={icon} size={21} />
          {label}
        </button>
      ))}
    </nav>
  );
  return (
    <div className={"studio" + (focused ? " focused" : "")}>
      <div className="workarea" data-practice-account={account?.id}>
        {!focused && (
          <header className="mast">
            <div className="frame row apart">
              <button className="home" disabled={!ready || busy} onClick={() => go("today")}>
                <Brand />
              </button>
              {nav}
              {account ? (
                <button
                  className="account-button"
                  onClick={() => go("settings")}
                  disabled={!ready || busy}
                >
                  <Icon name="user" size={18} />
                  <span>{account.name}</span>
                </button>
              ) : loginEnabled ? (
                <a
                  href="/login"
                  className="account-button"
                  onClick={(e) => {
                    if (busy) e.preventDefault();
                  }}
                >
                  <Icon name="user" size={18} />
                  登录账号
                </a>
              ) : (
                <button className="account-button" onClick={() => go("settings")} disabled={busy}>
                  <Icon name={nativeAudio() ? "phone" : "device"} size={18} />
                  本机模式
                </button>
              )}
            </div>
          </header>
        )}
        <main className="frame">
          {issue && <Notice text={issue} retry={busy ? undefined : () => setRefresh((n) => n + 1)} />}
          {!ready ? (
            <div className="loading" role="status">
              正在打开练习册…
            </div>
          ) : section === "records" ? (
            <Records
              {...{
                today,
                days,
                stats,
                history,
                historyIssue,
                reloadHistory,
                clips,
                mode,
                store,
                changed,
              }}
              changeMode={setMode}
              statusChanged={updateStatus}
              account={!!account}
              go={() => go("today")}
              onReview={(c) => {
                go("today");
                select(c.lesson, c);
              }}
              onDeleted={(id) => {
                setStates((old) => {
                  const next = { ...old };
                  delete next[id];
                  return next;
                });
              }}
            />
          ) : section === "settings" ? (
            <Settings
              {...{ account, loginEnabled, store, prefs, saving, canEdit, clips, logout, notify }}
              change={change}
              reset={() => setRefresh((n) => n + 1)}
            />
          ) : (
            <>
              {!focused && (
                <div className="page-heading row apart today-title">
                  <div className="heading-today">
                    <h1>今日练习</h1>
                    <span className="heading-date">
                      <Icon name="calendar" size={17} />
                      {shortDate(today, true)}
                    </span>
                  </div>
                  <Choice
                    label="选择练习语言"
                    value={prefs.defaultLanguage}
                    onChange={(defaultLanguage) => void change({ defaultLanguage })}
                    options={[
                      ["zh", "中文"],
                      ["en", "English"],
                    ]}
                    disabled={busy || loading || saving || !canEdit}
                  />
                </div>
              )}
              {!selected || loading ? (
                <div className="loading" role="status">
                  准备今日练习…
                </div>
              ) : (
                <div className="layout main-layout">
                  <div className="reader-col">
                    {!focused && (
                      <div className="mobile-plan">
                        <button disabled={busy} onClick={() => setDrawer(true)}>
                          <Icon name="list" size={18} />
                          {step < 0 ? "今日计划" : "第 " + (step + 1) + " / " + items.length + " 篇"}
                          <Icon name="down" size={15} />
                        </button>
                        <span>
                          {items.filter((x) => done.has(x.uid)).length} 篇完成　·　连续 {stats.current}{" "}
                          天
                        </span>
                      </div>
                    )}
                    {step < 0 && (
                      <button
                        className="text-btn return"
                        disabled={busy}
                        onClick={() => select(items[0])}
                      >
                        <Icon name="prev" size={16} />
                        返回今日计划
                      </button>
                    )}
                    <ExerciseCard
                      key={selected.uid + ":" + String(restore)}
                      lesson={selected}
                      zone={timeZone}
                      account={account}
                      store={store}
                      draft={draft}
                      sentence={sentence}
                      status={selected.id ? states[selected.id] : undefined}
                      onBusy={setBusy}
                      busy={busy}
                      changed={changed}
                      notify={notify}
                      onStatus={updateStatus}
                      showHistory={() => {
                        setMode("device");
                        go("records");
                      }}
                      next={remaining ? () => select(remaining) : undefined}
                      size={prefs.size}
                      rate={prefs.voiceRate}
                      focused={focused}
                      onSize={(size) => void change({ size })}
                      focus={() => {
                        setFocused((v) => !v);
                        scrollHome();
                      }}
                      onSentence={(i) => {
                        setSentence(i);
                        setRestore(null);
                      }}
                    />
                  </div>
                  {!focused && (
                    <aside className="stack plan-aside">
                      {plan}
                      <StreakSummary
                        stats={stats}
                        days={days}
                        today={today}
                        show={() => go("records")}
                      />
                      {historyIssue && (
                        <Notice text={historyIssue} retry={() => void reloadHistory()} />
                      )}
                    </aside>
                  )}
                </div>
              )}
            </>
          )}
        </main>
      </div>
      {drawer && (
        <Sheet title="选择练习" close={() => setDrawer(false)}>
          {plan}
        </Sheet>
      )}
      {!focused && <div className="mobile-nav">{nav}</div>}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </div>
  );
}
