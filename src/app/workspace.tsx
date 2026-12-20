import { transcriptionConfig } from "@/lib/transcription-config";
import { getCurrentUser } from "@/auth";
import { acceptingUploads, decoderAvailable } from "@/lib/recording-inspection";
import { audioBackend } from "@/lib/audio-store";
import type { Section } from "@/practice/library";
import { Web } from "@/practice/web";
export async function Workspace({ section }: { section: Section }) {
  const loginEnabled = !!(process.env.NEXTAUTH_SECRET && process.env.DATABASE_URL);
  const user = loginEnabled ? await getCurrentUser() : null;
  const account = user
    ? {
        id: user.id,
        name: user.name ?? "练习者",
        email: user.email ?? "",
        canAssess: !!(
          transcriptionConfig() &&
          audioBackend() &&
          acceptingUploads() &&
          (await decoderAvailable())
        ),
        coach: !!(process.env.DEEPSEEK_API_KEY && process.env.ENABLE_TEXT_COACH === "1"),
      }
    : null;
  return <Web initial={section} loginEnabled={loginEnabled} account={account} />;
}
