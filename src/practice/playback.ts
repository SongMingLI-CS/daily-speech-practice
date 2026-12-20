// Primitives shared by the two platform players.
import { nativeAudio } from "./bridge";

export function clock(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return (
    String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0")
  );
}

export function pauseAll() {
  window.dispatchEvent(new Event("stop-practice-audio"));
  document.querySelectorAll("audio").forEach((a) => a.pause());
  if (nativeAudio()) nativeAudio()?.quiet();
  else window.speechSynthesis?.cancel();
  window.dispatchEvent(new Event("speech-finished"));
}
