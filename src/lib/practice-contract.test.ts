import { describe, expect, it } from "vitest";
import {
  existingPassword,
  loginSchema,
  newPassword,
  passwordSchema,
  registerSchema,
} from "./auth-validation";
import { formatDateKey } from "./date";
import { alignSpeech, tokenize } from "./alignment";
import { diffReferenceSegments, splitSentences } from "./speech-diff";
import { measureReading, validatedAdvice } from "./assessment-results";
import { validateExercises } from "./generation";
import {
  matchesContainer,
  MAX_AUDIO_BYTES,
  mediaType,
  readExactBody,
  ownedKey,
} from "./upload-validation";
import { lessonsFor } from "@/practice/library";

describe("账号输入兼容性", () => {
  const email = "fixture@local.test";
  it("允许旧密码走受控登录与改密，不允许再写入同类密码", () => {
    const old = "旧".repeat(28);
    expect(existingPassword.safeParse(old).success).toBe(true);
    expect(loginSchema.safeParse({ email, password: old }).success).toBe(true);
    expect(passwordSchema.safeParse({ currentPassword: old, newPassword: "Fixture123" }).success).toBe(
      true,
    );
    expect(newPassword.safeParse(old).success).toBe(false);
  });
  it.each([
    ["Abc12345", true],
    ["A1" + "界".repeat(23) + "a", true],
    ["A1" + "界".repeat(24), false],
    ["无英文字母123456", false],
    ["Abc2345", false],
    ["NoNumbers", false],
  ] as const)("注册和改密执行相同的字符与字节限制 %#", (password, allowed) => {
    expect(registerSchema.safeParse({ email, password, name: "离线测试" }).success).toBe(allowed);
    expect(passwordSchema.safeParse({ currentPassword: "before", newPassword: password }).success).toBe(
      allowed,
    );
  });
  it("不接受重复密码", () => {
    expect(
      passwordSchema.safeParse({ currentPassword: "Abc12345", newPassword: "Abc12345" }).success,
    ).toBe(false);
  });
});

describe("反馈使用同一条对齐轨迹", () => {
  it("全角与撇号归一并保留原始偏移", () => {
    const r = alignSpeech("ＡＢＣ don’t go!", "abc DON'T go", "en");
    expect(r.coverage).toBe(100);
    expect(r.tokens[1]).toEqual({ start: 4, end: 9, text: "don’t", matched: true });
  });
  it.each([
    ["今天今天", "今天", "zh", 50],
    ["one two three", "three two one", "en", 33],
    ["风雨如晦", "风如雨晦", "zh", 75],
  ] as const)("高亮与顺序覆盖率一致 %#", (reference, spoken, language, score) => {
    const r = alignSpeech(reference, spoken, language);
    const parts = diffReferenceSegments(reference, spoken, language);
    expect(parts.map((p) => p.text).join("")).toBe(reference);
    expect(parts.filter((p) => !p.matched)).toHaveLength(r.tokens.length - r.matched);
    expect(r.coverage).toBe(score);
  });
  it("语速取转写词数，缺失概率不补值", () => {
    const result = measureReading("We can do this", "en", 6000, { text: "we can" });
    expect(result).toMatchObject({
      score: 50,
      speakingRate: 20,
      recognitionConfidence: null,
      pronunciationScore: null,
      fluencyScore: null,
      feedbackSource: "rules",
    });
    expect(result.feedback).toContain("do");
  });
  it("无效的可选概率不污染基础结果", () => {
    expect(
      measureReading("山", "zh", 1200, { text: "山", logprobs: [{ logprob: 2 }] })
        .recognitionConfidence,
    ).toBeNull();
    expect(
      measureReading("山", "zh", 1200, { text: "山", logprobs: [{ logprob: Math.log(0.81) }] })
        .recognitionConfidence,
    ).toBe(81);
  });
  it.each([{}, null, { text: 0 }, { text: "山".repeat(4001) }, { text: "x".repeat(10001) }])(
    "上游缺字段、类型错误、超限可以保留录音再试 %#",
    (payload) => {
      expect(() => measureReading("早上好", "zh", 2600, payload)).toThrow("INVALID_RESPONSE");
    },
  );
  it.each(["", " ", "...", "，。"])("无可识别文字应提示重新录音 %#", (text) => {
    expect(() => measureReading("早上好", "zh", 2600, { text })).toThrow("NO_SPEECH");
  });
  it.each([0, 999, 180001, NaN, Infinity, 12345.6])("仅接受录音有效毫秒数 %#", (ms) => {
    expect(() => measureReading("早上好", "zh", ms, { text: "早" })).toThrow("INVALID_AUDIO");
  });
  const wrap = (feedback: string) => ({
    choices: [{ message: { content: JSON.stringify({ feedback }) } }],
  });
  it("建议必须通过结构和范围校验", () => {
    expect(validatedAdvice(wrap("读到句号时稍微停一下。"))).toContain("句号");
    for (const s of [
      "口音很好听。",
      "给你90分。",
      "请访问 https://example.org",
      "<b>加油</b>",
      "多读".repeat(100),
    ]) {
      expect(() => validatedAdvice(wrap(s))).toThrow();
    }
  });
});

describe("上传与读取", () => {
  it("容器与声明匹配，键绑定用户和题目", () => {
    const u = crypto.randomUUID(),
      k = "audio/" + u + "/12/" + crypto.randomUUID() + ".m4a";
    expect(ownedKey(k, u, 12)).toBe(true);
    expect(ownedKey(k, crypto.randomUUID(), 12)).toBe(false);
    expect(ownedKey(k, u, 13)).toBe(false);
    const body = new TextEncoder().encode("0000ftypM4A 12345678");
    expect(matchesContainer(body, "audio/mp4")).toBe(true);
    expect(matchesContainer(body, "audio/ogg")).toBe(false);
    expect(mediaType('audio/mp4;codecs="mp4a.40.2"')).toBe("audio/mp4");
    expect(mediaType("audio/mp4;other=1")).toBeNull();
  });
  it("拒绝截断、越界和超过上限的流", async () => {
    const req = () => new Request("http://localhost/", { method: "POST", body: new Uint8Array(12) });
    for (const size of [0, 11, 13, MAX_AUDIO_BYTES + 1])
      expect(await readExactBody(req(), size)).toBeNull();
    expect(await readExactBody(req(), 12)).toHaveLength(12);
  });
});

describe("练习日和材料", () => {
  it("同一时刻用设置的时区切换日期", () => {
    const at = new Date("2026-03-18T16:05:00Z");
    expect(formatDateKey(at, "Asia/Shanghai")).toBe("2026-03-19");
    expect(formatDateKey(at, "America/Los_Angeles")).toBe("2026-03-18");
  });
  for (const lang of ["en", "zh"] as const) {
    it(lang + " 轮换包含 18 篇不同材料，扩展篇数保持前缀，能分句", () => {
      const seen = new Set<string>();
      for (let i = 1; i <= 18; i++) {
        const day = "2026-01-" + String(i).padStart(2, "0");
        const five = lessonsFor(day, lang, 5);
        expect(new Set(five.map((x) => x.uid)).size).toBe(5);
        expect(five.slice(0, 3)).toEqual(lessonsFor(day, lang, 3));
        for (const lesson of five) {
          expect(splitSentences(lesson.content).length).toBeGreaterThan(1);
          expect(tokenize(lesson.content, lang).length).toBeGreaterThan(25);
          seen.add(lesson.content);
        }
      }
      expect(seen.size).toBe(18);
    });
    it(lang + " 生成结果拒绝数量错误、重复、意外字段和链接", () => {
      const { title, category, content } = lessonsFor("2026-12-20", lang, 1)[0];
      const item = { title, category, content };
      expect(validateExercises(JSON.stringify([item]), lang, 1, [])).toHaveLength(1);
      for (const bad of [
        [],
        [item, item],
        [{ ...item, extra: 1 }],
        [{ ...item, content: "abc" }],
        [{ ...item, title: "https://example.org" }],
      ]) {
        expect(() => validateExercises(JSON.stringify(bad), lang, 1, [])).toThrow();
      }
      expect(() => validateExercises(JSON.stringify([item]), lang, 1, [content + "!"])).toThrow();
    });
  }
});
