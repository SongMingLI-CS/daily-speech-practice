ALTER TABLE "audio_uploads" ADD COLUMN "decoded_duration_ms" integer;
--> statement-breakpoint
ALTER TABLE audio_uploads ADD CONSTRAINT valid_decoded_duration
  CHECK (decoded_duration_ms BETWEEN 1000 AND 180000);
--> statement-breakpoint
-- Earlier builds could mark an attempt complete without a score. It cannot
-- establish a check-in, be played as a successful take or prevent a retry.
UPDATE audio_uploads a SET state='failed',error_code='LEGACY'
FROM user_progress p WHERE p.effective_upload_id=a.id AND p.score IS NULL
  AND p.score_version='legacy' AND a.state='completed';
--> statement-breakpoint
UPDATE user_progress SET status='failed',effective_upload_id=NULL,
  completed_at=NULL,practice_day=NULL,submitted_zone=NULL
WHERE score_version='legacy' AND status='completed' AND score IS NULL;
--> statement-breakpoint
-- A legacy result without a time is a dated lesson, not a new check-in.
UPDATE user_progress p SET practice_day=e.date,submitted_zone='legacy-estimate'
FROM exercises e WHERE p.exercise_id=e.id AND p.status='completed'
  AND p.score_version='legacy' AND p.score IS NOT NULL AND p.practice_day IS NULL;
--> statement-breakpoint
-- Failed legacy attempts cannot reserve the day of a future success.
UPDATE user_progress SET completed_at=NULL,practice_day=NULL,submitted_zone=NULL
WHERE score_version='legacy' AND status<>'completed' AND completed_at IS NOT NULL;
