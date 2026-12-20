import { z } from "zod";
import type { Language } from "@/practice/library";
import { tokenize } from "@/lib/alignment";
const field = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[<>]|https?:|www\.|[\u0000-\u0008\u000B-\u001F]/i.test(s));
const item = z.object({ title: field(60), category: field(18), content: field(1800) }).strict();

export function validateExercises(raw: string, language: Language, count: number, previous: string[]) {
  if (raw.length > 25000) throw new Error("INVALID_LENGTH");
  const parsed = z
    .array(item)
    .length(count)
    .parse(JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")));
  const key = (s: string) => tokenize(s, language).join(" ");
  const known = new Set(previous.map(key));
  for (const { content } of parsed) {
    const n = tokenize(content, language).length;
    const han = content.match(/\p{Script=Han}/gu)?.length ?? 0;
    const valid =
      language === "zh" ? han >= 45 && han / n > 0.75 && n <= 380 : n >= 35 && n <= 230 && han === 0;
    if (!valid || known.has(key(content))) throw new Error("INVALID_MATERIAL");
    known.add(key(content));
  }
  return parsed;
}
