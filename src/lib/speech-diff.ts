import { alignSpeech } from "@/lib/alignment";

export type DiffLanguage = "zh" | "en";

export interface ReferenceToken {
  /** 参考文本中的原始子串 */
  text: string;
  /** 在参考文本中的起始下标（含） */
  start: number;
  /** 在参考文本中的结束下标（不含） */
  end: number;
  /** 该 token 是否被转写文本覆盖 */
  matched: boolean;
}

export interface DiffSegment {
  text: string;
  /** false 表示「遗漏/未读」，应在界面中高亮 */
  matched: boolean;
}

export interface SentenceSpan {
  text: string;
  start: number;
  end: number;
}

export interface SentenceDiff {
  text: string;
  segments: DiffSegment[];
  matched: number;
  total: number;
  coverage: number;
  passed: boolean;
}

const SENTENCE_ENDERS = new Set([".", "。", "．", "！", "!", "？", "?", "；", ";", "\n"]);

export function diffReferenceTokens(
  reference: string,
  transcript: string,
  language: DiffLanguage,
): ReferenceToken[] {
  return alignSpeech(reference, transcript, language).tokens;
}

export function diffReferenceSegments(
  reference: string,
  transcript: string,
  language: DiffLanguage,
): DiffSegment[] {
  const tokens = diffReferenceTokens(reference, transcript, language);
  const segments: DiffSegment[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.start > cursor) {
      segments.push({ text: reference.slice(cursor, token.start), matched: true });
    }
    segments.push({ text: token.text, matched: token.matched });
    cursor = token.end;
  }
  if (cursor < reference.length) {
    segments.push({ text: reference.slice(cursor), matched: true });
  }
  return segments;
}

export function splitSentences(content: string): SentenceSpan[] {
  const sentences: SentenceSpan[] = [];
  const length = content.length;
  let cursor = 0;

  while (cursor < length) {
    while (cursor < length && /\s/.test(content[cursor])) cursor += 1;
    if (cursor >= length) break;

    const start = cursor;
    while (cursor < length) {
      const char = content[cursor];
      // Keep decimal values, e.g. 1.25, in the same spoken unit.
      if (
        SENTENCE_ENDERS.has(char) &&
        !(char === "." && /\d/.test(content[cursor - 1]) && /\d/.test(content[cursor + 1]))
      )
        break;
      cursor++;
    }
    if (cursor < length) {
      const marker = content[cursor++];
      if (marker !== "\n")
        while (cursor < length && /[。！？!?.．；;”’」』》）)\]"]/.test(content[cursor])) cursor++;
    }

    const text = content.slice(start, cursor).trim();
    if (text) sentences.push({ text, start, end: cursor });
  }

  return sentences;
}

export function diffSentences(
  content: string,
  transcript: string,
  language: DiffLanguage,
  passThreshold = 60,
): SentenceDiff[] {
  const sentences = splitSentences(content);
  if (sentences.length === 0) return [];

  const tokens = diffReferenceTokens(content, transcript, language);

  return sentences.map((sentence) => {
    const sentenceTokens = tokens.filter(
      (token) => token.start >= sentence.start && token.end <= sentence.end,
    );
    const matchedCount = sentenceTokens.filter((token) => token.matched).length;
    const total = sentenceTokens.length;
    const coverage = total === 0 ? 100 : Math.round((matchedCount / total) * 100);

    const segments: DiffSegment[] = [];
    let cursor = sentence.start;
    for (const token of sentenceTokens) {
      if (token.start > cursor) {
        segments.push({ text: content.slice(cursor, token.start), matched: true });
      }
      segments.push({ text: token.text, matched: token.matched });
      cursor = token.end;
    }
    if (cursor < sentence.end) {
      segments.push({ text: content.slice(cursor, sentence.end), matched: true });
    }

    return {
      text: sentence.text,
      segments,
      matched: matchedCount,
      total,
      coverage,
      passed: total === 0 || coverage >= passThreshold,
    };
  });
}
