import { alignSpeech, tokenize } from "@/lib/alignment";
export { tokenize };

export interface BaselineSpeechScores {
  pronunciation: number;
  fluency: number;
  completeness: number;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function calculateCompletenessScore(
  reference: string,
  transcript: string,
  language: "zh" | "en",
) {
  return alignSpeech(reference, transcript, language).coverage;
}

export function recognitionConfidence(
  logprobs: Array<{ logprob?: number }> | undefined,
): number | null {
  const usable = logprobs
    ?.map((item) => item.logprob)
    .filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value) && value <= 0,
    );
  if (!usable?.length) return null;
  const meanProbability = usable.reduce((sum, logprob) => sum + Math.exp(logprob), 0) / usable.length;
  return clampScore(meanProbability * 100);
}

/** Historical v1 calibration only. The current pipeline displays observed rate. */
export function calculateFluencyScore(
  reference: string,
  durationMs: number,
  language: "zh" | "en",
): number {
  const units = tokenize(reference, language).length;
  if (units === 0 || durationMs <= 0) return 0;
  const expectedUnitsPerMinute = language === "zh" ? 240 : 140;
  const actualUnitsPerMinute = units / (durationMs / 60_000);
  const ratio = actualUnitsPerMinute / expectedUnitsPerMinute;
  const deviation = Math.abs(Math.log(Math.max(ratio, 0.05)));
  return clampScore(100 - deviation * 45);
}

/** Only for compatibility with legacy score tests. Never mix generations. */
export function calculateOverallScore(scores: BaselineSpeechScores): number {
  return clampScore(scores.pronunciation * 0.35 + scores.fluency * 0.35 + scores.completeness * 0.3);
}
