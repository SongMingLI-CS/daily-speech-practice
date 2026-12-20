import { z } from "zod";
import { alignSpeech } from "@/lib/alignment";
import { recognitionConfidence } from "@/lib/speech-score";

const transcription = z.object({
  text: z.string().max(10000).trim(),
  logprobs: z
    .array(z.object({ logprob: z.number().max(0).optional() }))
    .max(10000)
    .optional()
    .catch(undefined),
});
const advice = z
  .object({
    feedback: z
      .string()
      .trim()
      .min(5)
      .max(180)
      .refine((v) => !/https?:|www\.|<|>|音色|口音|音准|分贝|声带|嗓音|发音标准|[0-9]+分/i.test(v)),
  })
  .strict();
export function validatedAdvice(payload: unknown) {
  const data = z
    .object({
      choices: z.array(z.object({ message: z.object({ content: z.string().max(1600) }) })).min(1),
    })
    .parse(payload);
  return advice.parse(JSON.parse(data.choices[0].message.content)).feedback;
}

export function measureReading(
  reference: string,
  language: "zh" | "en",
  durationMs: number,
  response: unknown,
) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 1000 || durationMs > 180000)
    throw new Error("INVALID_AUDIO");
  const result = transcription.safeParse(response);
  if (!result.success) throw new Error("INVALID_RESPONSE");
  const { text, logprobs } = result.data;
  if (!text) throw new Error("NO_SPEECH");
  let alignment: ReturnType<typeof alignSpeech>;
  try {
    alignment = alignSpeech(reference, text, language);
  } catch {
    throw new Error("INVALID_RESPONSE");
  }
  const { tokens, spoken, coverage, matched } = alignment;
  if (!spoken || !tokens.length) throw new Error("NO_SPEECH");
  const missed = tokens.find((t) => !t.matched)?.text;
  return {
    transcript: text,
    score: coverage,
    scoreVersion: "coverage-v2",
    completenessScore: coverage,
    fluencyScore: null,
    pronunciationScore: null,
    recognitionConfidence: recognitionConfidence(logprobs),
    speakingRate: Math.round((spoken * 60000) / durationMs),
    feedbackSource: "rules",
    feedback: missed
      ? `按顺序匹配了 ${matched} / ${tokens.length} 个${language === "zh" ? "字" : "词"}。回听「${missed.slice(0, 24)}」附近，先确认是否为识别偏差。`
      : "转写覆盖了全文。回听最后一句，试着在关键词前稍作停顿，再比较两次表达。",
  };
}
