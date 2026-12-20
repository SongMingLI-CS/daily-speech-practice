CREATE TABLE "audio_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"exercise_id" integer NOT NULL,
	"request_id" uuid NOT NULL,
	"expected_revision" integer NOT NULL,
	"backend" text NOT NULL,
	"object_key" text NOT NULL,
	"media_type" text NOT NULL,
	"declared_bytes" integer NOT NULL,
	"digest" text,
	"expires_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'issued' NOT NULL,
	"duration_ms" integer,
	"submitted_at" timestamp with time zone,
	"submitted_zone" text,
	"practice_day" date,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"next_run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error_code" text,
	CONSTRAINT "audio_uploads_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "upload_request_unique" UNIQUE("user_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "cleanup_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"backend" text NOT NULL,
	"object_key" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	"reason" text NOT NULL,
	CONSTRAINT "cleanup_jobs_object_key_unique" UNIQUE("object_key")
);
--> statement-breakpoint
CREATE TABLE "provider_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operation_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"elapsed_ms" integer,
	"status" text DEFAULT 'unknown' NOT NULL,
	"units" integer,
	"model" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "active_upload_id" uuid;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "effective_upload_id" uuid;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "practice_day" date;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "submitted_zone" text;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "score_version" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "feedback_source" text;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "recognition_confidence" integer;--> statement-breakpoint
ALTER TABLE "user_progress" ADD COLUMN "speaking_rate" integer;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "session_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "audio_uploads" ADD CONSTRAINT "audio_uploads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio_uploads" ADD CONSTRAINT "audio_uploads_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "upload_subject" ON "audio_uploads" USING btree ("user_id","exercise_id");--> statement-breakpoint
CREATE INDEX "upload_due" ON "audio_uploads" USING btree ("state","next_run_at","id");--> statement-breakpoint
CREATE INDEX "upload_expiry" ON "audio_uploads" USING btree ("state","expires_at");--> statement-breakpoint
CREATE INDEX "upload_leases" ON "audio_uploads" USING btree ("state","lease_until");--> statement-breakpoint
CREATE INDEX "cleanup_due" ON "cleanup_jobs" USING btree ("next_run_at","id");--> statement-breakpoint
CREATE INDEX "provider_period" ON "provider_calls" USING btree ("started_at","stage");--> statement-breakpoint
CREATE INDEX "progress_calendar" ON "user_progress" USING btree ("user_id","practice_day","id");
--> statement-breakpoint
ALTER TABLE audio_uploads ADD CONSTRAINT valid_lease CHECK (
  (state='processing' AND lease_id IS NOT NULL AND lease_until IS NOT NULL)
  OR (state IN ('issued','writing','uploaded','pending','completed','failed','retired')
    AND lease_id IS NULL AND lease_until IS NULL)
);
--> statement-breakpoint
ALTER TABLE audio_uploads ADD CONSTRAINT valid_audio_backend CHECK (backend IN ('local','r2','legacy'));
--> statement-breakpoint
-- Historical submissions have no reliable confirmation timestamp. Preserve
-- the old completion calendar in its configured zone. Never rescore a success.
WITH zones AS (
  SELECT u.id, coalesce(z.name, 'Asia/Shanghai') AS zone
  FROM users u LEFT JOIN user_settings s ON s.user_id=u.id
  LEFT JOIN pg_timezone_names z ON z.name=s.time_zone
)
UPDATE user_progress p SET
  practice_day = (p.completed_at AT TIME ZONE zones.zone)::date,
  submitted_zone = zones.zone
FROM zones WHERE zones.id=p.user_id AND p.status='completed';
--> statement-breakpoint
-- Backfill only server-shaped historical object keys owned by this subject.
-- No old worker may still be running when this migration is applied.
INSERT INTO audio_uploads(user_id,exercise_id,request_id,expected_revision,backend,
  object_key,media_type,declared_bytes,expires_at,state,duration_ms,submitted_at,
  submitted_zone,practice_day,attempts,error_code)
SELECT p.user_id,p.exercise_id,gen_random_uuid(),0,'legacy',p.audio_key,
  CASE WHEN p.audio_key LIKE '%.ogg' THEN 'audio/ogg'
       WHEN p.audio_key LIKE '%.m4a' THEN 'audio/mp4' ELSE 'audio/webm' END,
  0,now(),CASE WHEN p.status='completed' THEN 'completed'
              WHEN p.attempts>=3 OR p.status='failed' THEN 'failed' ELSE 'pending' END,
  p.audio_duration_ms,coalesce(p.completed_at,p.started_at,e.created_at),
  coalesce(p.submitted_zone,'legacy-estimate'),coalesce(p.practice_day,e.date),greatest(p.attempts,0),
  CASE WHEN p.status='failed' OR p.attempts>=3 THEN 'LEGACY' END
FROM user_progress p JOIN exercises e ON e.id=p.exercise_id
WHERE p.audio_key ~ ('^audio/' || p.user_id::text || '/' || p.exercise_id::text ||
  '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webm|ogg|m4a)$');
--> statement-breakpoint
UPDATE user_progress p SET active_upload_id=a.id,
  effective_upload_id=CASE WHEN a.state='completed' THEN a.id END,
  status=a.state,started_at=NULL,last_error=NULL
FROM audio_uploads a WHERE p.user_id=a.user_id AND p.exercise_id=a.exercise_id;
--> statement-breakpoint
UPDATE user_progress SET status='failed',last_error=NULL,started_at=NULL
WHERE active_upload_id IS NULL AND status<>'completed';
