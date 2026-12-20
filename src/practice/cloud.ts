import type { AssessmentStatusPayload } from "@/types/assessment";
import { retryDelay } from "./polling";
import type { Clip, Preferences } from "./storage";
import { lessonsFor, type Lesson } from "./library";

export class RequestFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  const binary = body instanceof Blob;
  // An older tab must not read or upload under a different account's cookie.
  const subject =
    document.querySelector<HTMLElement>("[data-practice-account]")?.dataset.practiceAccount;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), binary ? 85000 : 60000);
  try {
    const response = await fetch("/api/" + path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
      headers: {
        ...(subject ? { "x-practice-account": subject } : {}),
        ...(headers ?? (body ? { "Content-Type": "application/json" } : {})),
      },
      body: binary ? body : body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.code !== "OK") {
      if (response.status === 401 && subject)
        throw new RequestFailure(
          "UNAUTHORIZED",
          "登录已失效或账号已切换，录音仍留在本机。请重新登录原账号。",
        );
      throw new RequestFailure(
        result?.code ?? "NETWORK",
        result?.message ?? "服务暂时不可用，请稍后重试",
        retryDelay(response.headers.get("Retry-After")),
      );
    }
    return result.data as T;
  } catch (err) {
    if (err instanceof RequestFailure) throw err;
    throw new RequestFailure("NETWORK", "没有收到服务器确认，请保留本地录音并重试");
  } finally {
    clearTimeout(timer);
  }
}

export interface Account {
  id: string;
  name: string;
  email: string;
  canAssess: boolean;
  coach: boolean;
}
export interface RemotePoint {
  exerciseId: number;
  date: string;
  title: string;
  language: string;
  category: string;
  score: number;
  durationMs: number | null;
  scoreVersion: string;
  assessedAt: string;
}
export interface Unfinished {
  exerciseId: number;
  title: string;
  day: string;
  attemptId: string;
  state: "failed" | "processing" | "pending";
  hasResult: boolean;
}
export interface History {
  unfinished: Unfinished[];
  moreUnfinished: boolean;
  selected: string;
  points: RemotePoint[];
  days: { day: string; count: number; score: number | null }[];
  cursor: string | null;
  today: string;
}

export async function serverLessons(settings: Preferences) {
  const language = settings.defaultLanguage,
    count = settings.dailyCount;
  type Response = {
    date: string;
    exercises: {
      id: number;
      title: string;
      category: string;
      content: string;
      progress: { status: string } | null;
    }[];
  };
  let data = await api<Response>(`exercises/today?language=${language}&count=${count}`);
  if (data.exercises.length < count) {
    try {
      data = await api<Response>("exercises/generate", "POST", { language, count });
    } catch (err) {
      if (!(err instanceof RequestFailure && err.code === "GENERATION_IN_PROGRESS")) throw err;
      for (const delay of [700, 1500, 3000, 6000, 10000, 15000, 15000]) {
        await new Promise((r) => setTimeout(r, delay));
        data = await api<Response>(`exercises/today?language=${language}&count=${count}`);
        if (data.exercises.length >= count) break;
      }
      if (data.exercises.length < count) throw err;
    }
  }
  const curated = lessonsFor(data.date, language, 5);
  const items: Lesson[] = data.exercises.map((ex, i) => {
    const local = curated.find((x) => x.content === ex.content);
    return {
      id: ex.id,
      uid: "server:" + ex.id,
      title: ex.title,
      category: ex.category,
      content: ex.content,
      language,
      date: data.date,
      tip: local?.tip ?? "先把每句话读完整，在标点处稍作停顿，再回听哪些词还可以强调。",
      picture: local?.picture ?? i % 4,
    };
  });
  return { date: data.date, items, known: data.exercises.filter((x) => !!x.progress).map((x) => x.id) };
}

// All GETs on this page share the status allowance, including reads right
// after a confirmation. Switching lessons must not bypass a server cooldown.
let pausedUntil = 0;
export async function assessment(id: number) {
  const remaining = pausedUntil - Date.now();
  if (remaining > 0)
    throw new RequestFailure("RATE_LIMITED", "评分查询暂时受限，稍后将自动刷新。", remaining);
  try {
    return await api<AssessmentStatusPayload>("assessments?exerciseId=" + id);
  } catch (error) {
    if (error instanceof RequestFailure && error.retryAfterMs > 0) {
      pausedUntil = Math.max(pausedUntil, Date.now() + error.retryAfterMs);
    }
    throw error;
  }
}
export async function sendClip(clip: Clip, blob: Blob) {
  const exerciseId = clip.lesson.id;
  const auth = await api<{ uploadId: string; state: string; confirmed: boolean }>(
    "uploads/audio",
    "POST",
    {
      exerciseId,
      requestId: clip.requestId,
      revision: clip.revision,
      contentType: blob.type,
      sizeBytes: blob.size,
    },
  );
  if (!auth.confirmed && auth.state !== "uploaded") {
    await api("uploads/audio/body", "POST", blob, {
      "x-upload-id": auth.uploadId,
      "Content-Type": blob.type,
    });
  }
  return api<{ attemptId: string; revision: number }>("uploads/audio", "PATCH", {
    exerciseId,
    uploadId: auth.uploadId,
    durationMs: clip.durationMs,
  });
}
