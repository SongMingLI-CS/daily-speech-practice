import type { ProgressStatus } from "@/types/exercise";

export interface SpeechAssessment {
  overallScore: number;
  pronunciationScore: number | null;
  fluencyScore: number | null;
  completenessScore: number | null;
  transcript: string;
  feedback: string;
  audioUrl: string;
  audioAvailable?: boolean;
  durationMs: number;
  assessedAt: string | null;
  practiceDay?: string | null;
  scoreVersion?: string;
  feedbackSource?: string | null;
  recognitionConfidence?: number | null;
  speakingRate?: number | null;
}

export interface AssessmentStatusPayload {
  /** Opaque condition for a destructive edit of this exact snapshot. */
  deleteVersion?: string;
  revision?: number;
  attemptId?: string | null;
  effectiveResult?: SpeechAssessment | null;
  retryable?: boolean;
  retryAfterMs?: number;
  nextAction?: "wait" | "rerecord" | "retry" | "review";
  errorCode?: string | null;
  status: ProgressStatus;
  assessment: SpeechAssessment | null;
  error: string | null;
  attempts: number;
  maxAttempts: number;
}
