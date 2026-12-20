import { toBuffer } from "./audio-metadata";
import { uid } from "./storage";
// Only the packaged, network-disabled Android activity exposes this bridge.
export interface NativeAudio {
  start(id: string, contextJson: string): void;
  context(id: string): string;
  stop(id: string): void;
  pause(id: string, paused: boolean): void;
  cancel(id: string): void;
  read(id: string, start: number): string;
  release(id: string): void;
  speak(text: string, language: string, rate: number): void;
  quiet(): void;
  beginPlay(id: string, size: number): void;
  addPlayData(id: string, data: string): boolean;
  play(id: string, position: number, rate: number): void;
  stopPlay(id: string): void;
  changePlay(id: string, position: number, rate: number): void;
  exportFile(name: string, type: string): void;
  writeChunk(data: string): void;
  finishFile(requestId: string): void;
  pickBackup(id: string): void;
  readBackup(id: string, offset: number): string;
  releaseBackup(id: string): void;
  openSettings(): void;
  restore(): void;
  setDark(value: boolean): void;
}
declare global {
  interface Window {
    PracticeAndroid?: NativeAudio;
    onPracticeBack?: () => boolean;
    practiceEvent?: (event: NativeEvent) => void;
  }
}
export interface NativeEvent {
  kind:
    | "start"
    | "progress"
    | "paused"
    | "resumed"
    | "ready"
    | "error"
    | "speechEnd"
    | "notice"
    | "speechError";
  id: string;
  bytes?: number;
  peak?: number;
  duration?: number;
  message?: string;
}

export function nativeAudio() {
  return typeof window === "object" ? window.PracticeAndroid : undefined;
}
export async function readAndroid(id: string, length: number) {
  const bridge = nativeAudio();
  if (!bridge || !Number.isSafeInteger(length) || length < 1 || length > 20971520)
    throw new Error("录音文件无效");
  return readChunks(length, (offset) => bridge.read(id, offset), "audio/mp4");
}

export async function readChunks(length: number, read: (offset: number) => string, type: string) {
  if (!Number.isSafeInteger(length) || length <= 0 || length > 20971520)
    throw new Error("INVALID_LENGTH");
  let pos = 0;
  const bytes = new Uint8Array(length);
  let blocks = 0;
  while (pos < length) {
    if (blocks++ % 4 === 3) await new Promise<void>((ok) => setTimeout(ok, 0));
    const block = atob(read(pos));
    if (!block.length || block.length + pos > length) throw new Error("录音读取不完整");
    for (let i = 0; i < block.length; i++) bytes[pos++] = block.charCodeAt(i);
  }
  return new Blob([bytes], { type });
}

export async function forEachAudioChunk(blob: Blob, send: (chunk: string) => void) {
  if (!blob.size || blob.size > 20971520) throw new Error("INVALID_RECORDING");
  const bytes = new Uint8Array(await toBuffer(blob));
  for (let i = 0; i < bytes.length; i += 24576) {
    if (i > 0 && i % 98304 === 0) await new Promise<void>((ok) => setTimeout(ok, 0));
    send(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  }
}

let exporting = false;
export async function pickAndroidBackup() {
  const bridge = nativeAudio();
  if (!bridge) throw new Error("NATIVE_UNAVAILABLE");
  const id = uid();
  const length = await new Promise<number>((resolve, reject) => {
    function stop() {
      clearTimeout(timer);
      window.removeEventListener("practice-backup", receive);
    }
    function receive(e: Event) {
      const detail = (e as CustomEvent).detail;
      if (detail?.id !== id) return;
      stop();
      if (detail.bytes < 0) reject(new Error("READ_FAILED"));
      else resolve(detail.bytes);
    }
    const timer = setTimeout(() => {
      stop();
      bridge.releaseBackup(id);
      reject(new Error("READ_TIMEOUT"));
    }, 120000);
    window.addEventListener("practice-backup", receive);
    try {
      bridge.pickBackup(id);
    } catch (err) {
      stop();
      reject(err);
    }
  });
  if (!length) return null;
  try {
    return await readChunks(
      length,
      (offset) => bridge.readBackup(id, offset),
      "application/octet-stream",
    );
  } finally {
    bridge.releaseBackup(id);
  }
}

type BackupResult = "verified" | "cancelled" | "failed" | "unverified";
function finishBackup(native: NativeAudio) {
  const id = uid();
  return new Promise<BackupResult>((resolve) => {
    function finish(result: BackupResult) {
      clearTimeout(timer);
      window.removeEventListener("practice-export", receive);
      resolve(result);
    }
    function receive(event: Event) {
      const detail = (event as CustomEvent).detail;
      if (detail?.id !== id) return;
      const status = detail.status;
      finish(
        status === "verified" || status === "cancelled" || status === "unverified" ? status : "failed",
      );
    }
    const timer = setTimeout(() => finish("unverified"), 600000);
    window.addEventListener("practice-export", receive);
    try {
      native.finishFile(id);
    } catch {
      finish("failed");
    }
  });
}

export async function exportBlob(blob: Blob, name: string) {
  const native = nativeAudio();
  if (native) {
    if (exporting) throw new Error("EXPORTING");
    exporting = true;
    try {
      native.exportFile(name, blob.type.split(";")[0]);
      await forEachAudioChunk(blob, (chunk) => native.writeChunk(chunk));
      if (blob.type === "application/octet-stream") return await finishBackup(native);
      native.finishFile("");
    } finally {
      exporting = false;
    }
    return;
  }
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
