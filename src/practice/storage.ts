import { measuredClip } from "./audio-metadata";
import { resolveTimeZone } from "@/lib/date";
import type { Count, Language, Lesson } from "./library";
export interface Preferences {
  defaultLanguage: Language;
  dailyCount: Count;
  timeZone: string;
  revision: number;
  size: number;
  theme: "light" | "dark" | "system";
  voiceRate: number;
}
export const DEFAULTS: Preferences = {
  defaultLanguage: "zh",
  dailyCount: 3,
  timeZone: "Asia/Shanghai",
  size: 1,
  theme: "light",
  voiceRate: 1,
  revision: 0,
};

export interface Clip {
  id: string;
  lesson: Lesson;
  day: string;
  savedAt: number;
  durationMs: number;
  sentence: number | null;
  draft: boolean;
  bytes: number;
  mediaType: string;
  /** Optimistic version within this IndexedDB scope. Legacy rows start at zero. */
  deviceVersion?: number;
  requestId?: string;
  revision?: number;
  sent?: boolean;
  attemptId?: string;
  /** Only an explicit local save counts toward the device calendar. */
  submittedOnly?: boolean;
}

export function uid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  return Array.from(
    b,
    (x, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + x.toString(16).padStart(2, "0"),
  ).join("");
}

export class LocalConflict extends Error {
  constructor() {
    super("这份录音已在其他窗口更新或删除，请重新打开练习记录。");
  }
}
export function sameVersion(before: Clip | undefined, expected: Clip) {
  return (
    !!before &&
    before.id === expected.id &&
    (before.deviceVersion ?? 0) === (expected.deviceVersion ?? 0)
  );
}
export function releaseSubmission(clip: Clip): Clip {
  return {
    ...clip,
    deviceVersion: (clip.deviceVersion ?? 0) + 1,
    draft: clip.draft || !!clip.submittedOnly,
    submittedOnly: false,
    sent: false,
    attemptId: undefined,
    requestId: undefined,
    revision: undefined,
  };
}

function open(scope: string) {
  return new Promise<IDBDatabase>((ok, no) => {
    const req = indexedDB.open("daily-speech-2:" + scope, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("clips", { keyPath: "id" });
      db.createObjectStore("audio");
      db.createObjectStore("preferences");
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      ok(db);
    };
    req.onerror = () => no(req.error);
    req.onblocked = () => no(new Error("请关闭其他练习窗口后重试"));
  });
}

export class StudioStore {
  constructor(readonly scope: string) {}
  // Session-only corrections for old local clips. Opening a recording must not write to IndexedDB.
  private readonly timing = new Map<string, Pick<Clip, "durationMs" | "deviceVersion">>();
  private async action<T>(
    stores: string[],
    write: boolean,
    run: (tx: IDBTransaction, finish: (value: T) => void, conflict: () => void) => void,
  ): Promise<T> {
    const db = await open(this.scope);
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(stores, write ? "readwrite" : "readonly");
        let value: T;
        tx.oncomplete = () => resolve(value);
        tx.onabort = () => reject(tx.error ?? new Error("保存中断"));
        tx.onerror = () => reject(tx.error ?? new Error("无法读写本机存储"));
        try {
          run(
            tx,
            (v) => {
              value = v;
            },
            () => {
              reject(new LocalConflict());
              tx.abort();
            },
          );
        } catch (e) {
          tx.abort();
          reject(e);
        }
      });
    } finally {
      db.close();
    }
  }
  list() {
    return this.action<Clip[]>(["clips"], false, (tx, done) => {
      const query = tx.objectStore("clips").getAll();
      query.onsuccess = () => {
        const list = (query.result as Clip[]).sort((a, b) => b.savedAt - a.savedAt);
        if (!this.timing.size) return done(list);
        done(
          list.map((clip) => {
            const entry = this.timing.get(clip.id);
            return entry && entry.deviceVersion === clip.deviceVersion
              ? { ...clip, durationMs: entry.durationMs }
              : clip;
          }),
        );
      };
    });
  }
  audio(id: string) {
    return this.action<Blob>(["audio"], false, (tx, done) => {
      const query = tx.objectStore("audio").get(id);
      query.onsuccess = () => {
        if (query.result instanceof Blob) done(query.result);
        else tx.abort();
      };
    });
  }
  async take(clip: Clip) {
    const blob = await this.audio(clip.id);
    const measured = await measuredClip(clip, blob);
    if (measured !== clip)
      this.timing.set(clip.id, { durationMs: measured.durationMs, deviceVersion: clip.deviceVersion });
    return { clip: measured, blob };
  }
  // History lists only metadata. Blob and metadata commit in the same transaction.
  async save(clip: Clip, audio?: Blob, replaceDraft?: Clip) {
    if (audio) clip = await measuredClip(clip, audio);
    return this.action<Clip>(["clips", "audio"], true, (tx, done, conflict) => {
      const meta = tx.objectStore("clips"),
        data = tx.objectStore("audio");
      const next = { ...clip, deviceVersion: (clip.deviceVersion ?? 0) + 1 };
      if (audio) {
        if (!audio.size || audio.size !== clip.bytes) throw new Error("录音长度无效");
        // New takes have unique IDs. Never overwrite audio on a retry.
        data.add(audio, clip.id);
        meta.add(next);
        done(next);
      } else {
        const old = meta.get(clip.id);
        old.onsuccess = () => {
          const before = old.result as Clip | undefined;
          if (
            !before ||
            !sameVersion(before, clip) ||
            (before.sent && !clip.sent) ||
            (before.requestId && clip.requestId && before.requestId !== clip.requestId)
          ) {
            conflict();
            return;
          }
          const localSaved = !before.draft && !before.submittedOnly;
          const updated = {
            ...next,
            draft: clip.draft && before.draft,
            ...(localSaved ? { day: before.day, savedAt: before.savedAt, submittedOnly: false } : {}),
          };
          meta.put(updated);
          done(updated);
        };
      }
      if (replaceDraft && replaceDraft.id !== clip.id) {
        const previous = meta.get(replaceDraft.id);
        previous.onsuccess = () => {
          // A second tab may have confirmed, uploaded or edited this draft.
          if (
            previous.result?.draft &&
            !previous.result.requestId &&
            sameVersion(previous.result, replaceDraft)
          ) {
            meta.delete(replaceDraft.id);
            data.delete(replaceDraft.id);
          }
        };
      }
    });
  }
  resetSubmission(match: { attemptId: string } | { exerciseId: number }) {
    return this.action<void>(["clips"], true, (tx) => {
      const meta = tx.objectStore("clips");
      const request = meta.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const clip = cursor.value as Clip;
        if (
          "attemptId" in match
            ? clip.attemptId === match.attemptId
            : clip.lesson.id === match.exerciseId && (clip.sent || clip.requestId)
        )
          cursor.update(releaseSubmission(clip));
        cursor.continue();
      };
    });
  }
  remove(expected: Clip) {
    return this.action<void>(["clips", "audio"], true, (tx, _done, conflict) => {
      const clips = tx.objectStore("clips");
      const old = clips.get(expected.id);
      old.onsuccess = () => {
        if (!sameVersion(old.result, expected)) {
          conflict();
          return;
        }
        clips.delete(expected.id);
        tx.objectStore("audio").delete(expected.id);
      };
    });
  }
  // Take audio and metadata from a single snapshot. An edited or deleted
  // source invalidates the selection instead of silently shrinking the backup.
  snapshot(selected: Clip[]) {
    if (this.scope !== "device" || !selected.length) throw new LocalConflict();
    return this.action<{ clip: Clip; audio: Blob }[]>(
      ["clips", "audio"],
      false,
      (tx, done, conflict) => {
        const result: { clip: Clip; audio: Blob }[] = [];
        done(result);
        selected.forEach((expected, index) => {
          const meta = tx.objectStore("clips").get(expected.id);
          const data = tx.objectStore("audio").get(expected.id);
          data.onsuccess = () => {
            if (
              !sameVersion(meta.result, expected) ||
              !(data.result instanceof Blob) ||
              data.result.size !== meta.result.bytes
            ) {
              conflict();
              return;
            }
            result[index] = { clip: meta.result, audio: data.result };
          };
        });
      },
    );
  }
  mergeBackup(rows: { clip: Clip; audio: Blob }[]) {
    if (this.scope !== "device") throw new LocalConflict();
    return this.action<number>(["clips", "audio"], true, (tx, done) => {
      const clips = tx.objectStore("clips"),
        audioStore = tx.objectStore("audio");
      let added = 0;
      done(0);
      for (const { clip, audio } of rows) {
        if (clip.lesson.id !== undefined || clip.sent || clip.requestId || audio.size !== clip.bytes)
          throw new Error("Invalid local recording");
        const query = clips.get(clip.id);
        query.onsuccess = () => {
          if (query.result) return;
          try {
            // New device version protects against a stale tab after a clear/restore.
            clips.add({ ...clip, deviceVersion: Date.now() });
            audioStore.add(audio, clip.id);
            done(++added);
          } catch {
            tx.abort();
          }
        };
      }
    });
  }
  prefs() {
    return this.action<Preferences>(["preferences"], false, (tx, done) => {
      const query = tx.objectStore("preferences").get("display");
      query.onsuccess = () => {
        const saved = {
          ...DEFAULTS,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...query.result,
        };
        done({ ...saved, timeZone: resolveTimeZone(saved.timeZone) });
      };
    });
  }
  setPrefs(value: Preferences) {
    return this.action<void>(["preferences"], true, (tx) => {
      tx.objectStore("preferences").put(value, "display");
    });
  }
  // A bulk clear must not remove newer recordings that the confirmation UI
  // never showed. Account erasure intentionally clears its entire scope.
  clear(expected?: Clip[]) {
    return this.action<void>(["clips", "audio", "preferences"], true, (tx, _done, conflict) => {
      const clearAll = () => {
        for (const name of ["clips", "audio", "preferences"]) tx.objectStore(name).clear();
      };
      if (!expected) {
        clearAll();
        return;
      }
      const query = tx.objectStore("clips").getAll();
      query.onsuccess = () => {
        const current = new Map((query.result as Clip[]).map((clip) => [clip.id, clip]));
        if (
          expected.length !== current.size ||
          !expected.every((clip) => sameVersion(current.get(clip.id), clip))
        ) {
          conflict();
          return;
        }
        clearAll();
      };
    });
  }
}
