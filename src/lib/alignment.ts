type Language = "zh" | "en";
const LIMIT = 4000;
function spans(text: string, language: Language) {
  const tokens: Array<{ key: string; start: number; end: number }> = [];
  const regex =
    language === "zh"
      ? /[\p{Script=Han}a-z0-9Ａ-Ｚａ-ｚ０-９]/giu
      : /[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+(?:['’][A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+)*/gu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (tokens.length >= LIMIT) throw new RangeError("TOO_MANY_TOKENS");
    const start = match.index!;
    tokens.push({
      key: match[0].normalize("NFKC").toLowerCase().replace(/’/g, "'"),
      start,
      end: start + match[0].length,
    });
  }
  return tokens;
}

export function tokenize(text: string, language: Language) {
  return spans(text, language).map((t) => t.key);
}

// One deterministic LCS trace serves both the coverage figure and highlighting.
// Two length rows, one byte per direction, capped at 4000 x 4000.
export function alignSpeech(reference: string, transcript: string, language: Language) {
  const left = spans(reference, language),
    right = tokenize(transcript, language);
  const width = right.length + 1;
  let prev = new Uint16Array(width),
    current = new Uint16Array(width);
  const trace = new Uint8Array((left.length + 1) * width);
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j < width; j++) {
      const pos = i * width + j;
      if (left[i - 1].key === right[j - 1]) {
        current[j] = prev[j - 1] + 1;
        trace[pos] = 1;
      } else if (prev[j] >= current[j - 1]) {
        current[j] = prev[j];
        trace[pos] = 2;
      } else current[j] = current[j - 1];
    }
    [prev, current] = [current, prev];
  }
  const tokens = left.map(({ start, end }) => ({
    start,
    end,
    text: reference.slice(start, end),
    matched: false,
  }));
  let i = left.length,
    j = right.length;
  while (i && j) {
    const dir = trace[i * width + j];
    if (dir === 1) {
      tokens[--i].matched = true;
      j--;
    } else if (dir === 2) i--;
    else j--;
  }
  const matched = prev[right.length];
  return {
    tokens,
    matched,
    spoken: right.length,
    coverage: left.length ? Math.round((100 * matched) / left.length) : 0,
  };
}
