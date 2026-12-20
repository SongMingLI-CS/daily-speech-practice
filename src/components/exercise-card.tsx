import { useEffect, useRef, useState } from "react";
import { splitSentences } from "@/lib/speech-diff";
import { Landscape } from "@/practice/landscape";
import { Icon } from "@/practice/icons";
import { ButtonIcon, Choice, Player, Notice, pauseAll } from "@/practice/ui";
import { nativeAudio } from "@/practice/bridge";
import { RecordBar, type RecorderProps } from "@/practice/record-bar";
import { lessonLength } from "@/practice/library";
import { SentenceDrill } from "./sentence-drill";

interface Props extends RecorderProps {
  size: number;
  rate: number;
  focused: boolean;
  busy: boolean;
  onSize: (v: number) => void;
  focus: () => void;
  onSentence: (n: number | null) => void;
}

export function ExerciseCard(props: Props) {
  const { lesson, rate, size, onSize, sentence, onSentence, busy, focused, focus, status } = props;
  const { seconds, units } = lessonLength(lesson);
  const [speaking, setSpeaking] = useState(false);
  const [speechIssue, setSpeechIssue] = useState("");
  const [fontMenu, setFontMenu] = useState(false);
  const [highlight, setHighlight] = useState(true);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const fontBox = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sentence === null || innerWidth > 930) return;
    const frame = requestAnimationFrame(() => {
      const bar = toolbar.current;
      const reader = bar?.closest(".reader-inner");
      const line = reader?.querySelector(".prose");
      const controls = reader?.querySelector(".record-area");
      if (!bar || !line || !controls) return;
      const bottom = Math.min(controls.getBoundingClientRect().top, innerHeight);
      if (line.getBoundingClientRect().bottom > bottom - 8 || bar.getBoundingClientRect().top < 0) {
        bar.scrollIntoView({ block: "start" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [sentence, size, focused]);
  const result = status?.effectiveResult ?? status?.assessment;
  const trace = result?.scoreVersion === "coverage-v2" ? result.transcript : undefined;
  useEffect(() => {
    function ended(e: Event) {
      setSpeaking(false);
      if ((e as CustomEvent).detail) setSpeechIssue((e as CustomEvent).detail);
    }
    function outside(e: PointerEvent) {
      if (!fontBox.current?.contains(e.target as Node)) setFontMenu(false);
    }
    document.addEventListener("pointerdown", outside);
    window.addEventListener("speech-finished", ended);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("speech-finished", ended);
      utterance.current = null;
      pauseAll();
    };
  }, []);
  function speak() {
    pauseAll();
    setSpeechIssue("");
    if (speaking) return;
    const lang = lesson.language === "zh" ? "zh-CN" : "en-US";
    const text = sentence === null ? lesson.content : splitSentences(lesson.content)[sentence]?.text;
    if (!text) return;
    const native = nativeAudio();
    if (native) {
      setSpeaking(true);
      native.speak(text, lang, rate);
      return;
    }
    const service = window.speechSynthesis;
    const voice = service
      ?.getVoices()
      .find((v) => v.localService && v.lang.toLowerCase().startsWith(lesson.language));
    if (!voice) {
      setSpeechIssue("本机未发现对应语言的离线朗读声音。可在系统语音设置中添加，或直接开始练习。");
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.voice = voice;
    u.rate = rate;
    u.onend = () => {
      if (utterance.current === u) setSpeaking(false);
    };
    u.onerror = (e) => {
      if (utterance.current !== u) return;
      setSpeaking(false);
      if (!["canceled", "interrupted"].includes(e.error))
        setSpeechIssue("系统未能朗读，请检查本机语音设置。");
    };
    utterance.current = u;
    setSpeaking(true);
    service.speak(u);
  }
  return (
    <article className={"reader card picture-" + lesson.picture}>
      <div className="cover">
        <Landscape picture={lesson.picture} />
        <div className="cover-copy">
          <div className="eyebrow">
            <span className="category">{lesson.category}</span>
            <span>
              {units} {lesson.language === "zh" ? "字" : "词"}
            </span>
            <i />约 {seconds} 秒
          </div>
          <h2 lang={lesson.language === "zh" ? "zh-CN" : "en"}>{lesson.title}</h2>
        </div>
      </div>
      <div className="reader-inner">
        <div ref={toolbar} className="toolbar row apart">
          <Choice
            label="练习模式"
            options={[
              ["all", "全文朗读"],
              ["part", "逐句练习"],
            ]}
            value={sentence === null ? "all" : "part"}
            onChange={(mode) => {
              pauseAll();
              onSentence(mode === "all" ? null : 0);
            }}
            disabled={busy}
          />
          <div className="row tight">
            <button
              className={"tool" + (speaking ? " active" : "")}
              title="使用本机系统语音"
              disabled={busy}
              onClick={speak}
            >
              <Icon name={speaking ? "stop" : "speaker"} size={19} />
              {speaking ? "停止" : "听示范"}
            </button>
            <div className="font-box" ref={fontBox}>
              <button
                className="font-button"
                aria-expanded={fontMenu}
                aria-label="调整字号"
                onClick={() => setFontMenu((v) => !v)}
              >
                A<span>a</span>
              </button>
              {fontMenu && (
                <div className="font-pop row">
                  <ButtonIcon
                    name="minus"
                    label="缩小字号"
                    disabled={busy || size === 0}
                    onClick={() => onSize(size - 1)}
                  />
                  <span>{["小", "标准", "大", "特大"][size]}</span>
                  <ButtonIcon
                    name="plus"
                    label="放大字号"
                    disabled={busy || size === 3}
                    onClick={() => onSize(size + 1)}
                  />
                </div>
              )}
            </div>
            <ButtonIcon
              name={focused ? "shrink" : "enlarge"}
              label={focused ? "退出专注" : "专注朗读"}
              active={focused}
              onClick={focus}
            />
          </div>
        </div>
        <div className={"scale-" + size}>
          <SentenceDrill
            content={lesson.content}
            language={lesson.language}
            locked={busy}
            index={sentence}
            setIndex={(n) => {
              pauseAll();
              onSentence(n);
            }}
            transcript={highlight ? trace : undefined}
          />
        </div>
        <Notice text={speechIssue} />
        <div className="tip">
          <Icon name="bulb" size={19} />
          <span>
            <strong>练习提示</strong>
            {lesson.tip}
          </span>
        </div>
        <RecordBar key={sentence ?? "whole"} {...props} />
        {result && sentence === null && (
          <section className="assessment">
            <div className="row apart">
              <strong>{status?.status === "completed" ? "本次反馈" : "上次有效反馈"}</strong>
              <span className="chip">
                {result.scoreVersion === "coverage-v2"
                  ? `文字覆盖率 ${result.overallScore}%`
                  : `旧版综合分 ${result.overallScore}`}
              </span>
            </div>
            <p>{result.feedback}</p>
            {trace && (
              <p className="muted small">
                转写语速约 {result.speakingRate} {lesson.language === "zh" ? "字" : "词"}/分 ·
                识别置信度{" "}
                {result.recognitionConfidence == null ? "未提供" : result.recognitionConfidence + "%"}
                <br />
                {result.feedbackSource === "text-coach"
                  ? "文字建议由 AI 辅助生成"
                  : "反馈来自文字对照规则"}
                ，不评价声学发音。
              </p>
            )}
            <details>
              <summary>查看转写文字</summary>
              <p>{result.transcript}</p>
            </details>
            {trace && (
              <button className="text-btn" onClick={() => setHighlight((v) => !v)}>
                {highlight ? "隐藏" : "显示"}未匹配标记
              </button>
            )}
            {result.audioAvailable === false && <p className="muted small">这条旧记录没有可用录音。</p>}
            {!busy && result.audioAvailable !== false && (
              <Player
                key={result.assessedAt}
                source={result.audioUrl}
                duration={result.durationMs}
                name="云端有效录音"
              />
            )}
          </section>
        )}
      </div>
    </article>
  );
}
