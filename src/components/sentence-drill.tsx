import { Icon } from "@/practice/icons";
import { splitSentences, diffReferenceSegments } from "@/lib/speech-diff";

export function SentenceDrill({
  content,
  index,
  setIndex,
  locked,
  language,
  transcript,
}: {
  content: string;
  index: number | null;
  setIndex: (i: number | null) => void;
  locked: boolean;
  language: "zh" | "en";
  transcript?: string;
}) {
  const sentences = splitSentences(content);
  const active = index === null ? content : (sentences[index]?.text ?? content);
  return (
    <div
      className={"passage" + (index !== null ? " drill" : "")}
      lang={language === "zh" ? "zh-CN" : "en"}
    >
      {index !== null && (
        <div className="row apart steps" lang="zh-CN">
          <button onClick={() => setIndex(index - 1)} disabled={locked || index === 0}>
            <Icon name="prev" size={16} />
            上一句
          </button>
          <strong>
            第 {index + 1} / {sentences.length} 句
          </strong>
          <button
            onClick={() => setIndex(index + 1)}
            disabled={locked || index === sentences.length - 1}
          >
            下一句
            <Icon name="more" size={16} />
          </button>
        </div>
      )}
      <div className="prose">
        {index === null && transcript
          ? diffReferenceSegments(content, transcript, language).map((part, i) =>
              part.matched ? part.text : <mark key={i}>{part.text}</mark>,
            )
          : active.split(/\n\s*\n/).map((text, i) => <p key={i}>{text}</p>)}
      </div>
      {index !== null && (
        <p className="muted small" lang="zh-CN">
          单句录音只存在本机，不会替换全文或计入整篇打卡。
        </p>
      )}
      {transcript && index === null && (
        <p className="muted small" lang="zh-CN">
          标记处未在转写中顺序匹配，可能有识别偏差。
        </p>
      )}
    </div>
  );
}
