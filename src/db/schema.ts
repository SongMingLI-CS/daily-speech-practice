import { relations } from "drizzle-orm";
import {
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  phone: text("phone").unique(),
  image: text("image"),
  sessionVersion: integer("session_version").default(1).notNull(),
  emailVerified: timestamp("email_verified", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const userCredentials = pgTable("user_credentials", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const oauthAccounts = pgTable(
  "oauth_accounts",
  {
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.provider, table.providerAccountId] })],
);

export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  defaultLanguage: text("default_language", { enum: ["zh", "en"] })
    .default("zh")
    .notNull(),
  revision: integer("revision").default(0).notNull(),
  dailyCount: integer("daily_count").default(3).notNull(),
  timeZone: text("time_zone").default("Asia/Shanghai").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const exercises = pgTable(
  "exercises",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    language: text("language", { enum: ["zh", "en"] }).notNull(),
    category: text("category").notNull(),
    date: date("date").notNull(),
    index: integer("exercise_index").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("exercises_date_language_index_unique").on(table.date, table.language, table.index),
  ],
);

export const exerciseGenerationLocks = pgTable(
  "exercise_generation_locks",
  {
    date: date("date").notNull(),
    language: text("language", { enum: ["zh", "en"] }).notNull(),
    ownerToken: uuid("owner_token").notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.date, table.language] })],
);

export const userProgress = pgTable(
  "user_progress",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseId: integer("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["pending", "processing", "completed", "failed"],
    })
      .default("pending")
      .notNull(),
    activeUploadId: uuid("active_upload_id"),
    effectiveUploadId: uuid("effective_upload_id"),
    revision: integer("revision").default(0).notNull(),
    practiceDay: date("practice_day"),
    submittedZone: text("submitted_zone"),
    scoreVersion: text("score_version").default("legacy").notNull(),
    feedbackSource: text("feedback_source"),
    recognitionConfidence: integer("recognition_confidence"),
    speakingRate: integer("speaking_rate"),
    audioUrl: text("audio_url"),
    audioKey: text("audio_key"),
    audioDurationMs: integer("audio_duration_ms"),
    transcript: text("transcript"),
    score: integer("score"),
    pronunciationScore: integer("pronunciation_score"),
    fluencyScore: integer("fluency_score"),
    completenessScore: integer("completeness_score"),
    feedback: text("feedback"),
    assessedAt: timestamp("assessed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    attempts: integer("attempts").default(0).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    lastError: text("last_error"),
  },
  (table) => [
    index("progress_calendar").on(table.userId, table.practiceDay, table.id),
    unique("user_progress_user_id_exercise_id_unique").on(table.userId, table.exerciseId),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  progress: many(userProgress),
}));

export const exercisesRelations = relations(exercises, ({ many }) => ({
  progress: many(userProgress),
}));

export const userProgressRelations = relations(userProgress, ({ one }) => ({
  user: one(users, {
    fields: [userProgress.userId],
    references: [users.id],
  }),
  exercise: one(exercises, {
    fields: [userProgress.exerciseId],
    references: [exercises.id],
  }),
}));

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Exercise = typeof exercises.$inferSelect;
export type NewExercise = typeof exercises.$inferInsert;

export type UserProgress = typeof userProgress.$inferSelect;
export type NewUserProgress = typeof userProgress.$inferInsert;

// Confirmation turns one immutable upload into one assessment attempt.
// The visible snapshot stays intact until a current lease publishes.
export const audioUploads = pgTable(
  "audio_uploads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseId: integer("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    requestId: uuid("request_id").notNull(),
    expectedRevision: integer("expected_revision").notNull(),
    backend: text("backend", { enum: ["local", "r2", "legacy"] }).notNull(),
    objectKey: text("object_key").notNull().unique(),
    mediaType: text("media_type").notNull(),
    declaredBytes: integer("declared_bytes").notNull(),
    digest: text("digest"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    state: text("state", {
      enum: [
        "issued",
        "writing",
        "uploaded",
        "pending",
        "processing",
        "completed",
        "failed",
        "retired",
      ],
    })
      .notNull()
      .default("issued"),
    durationMs: integer("duration_ms"),
    decodedDurationMs: integer("decoded_duration_ms"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    submittedZone: text("submitted_zone"),
    practiceDay: date("practice_day"),
    attempts: integer("attempts").default(0).notNull(),
    leaseId: uuid("lease_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).defaultNow().notNull(),
    errorCode: text("error_code"),
  },
  (t) => [
    unique("upload_request_unique").on(t.userId, t.requestId),
    index("upload_subject").on(t.userId, t.exerciseId),
    index("upload_due").on(t.state, t.nextRunAt, t.id),
    index("upload_expiry").on(t.state, t.expiresAt),
    index("upload_leases").on(t.state, t.leaseUntil),
  ],
);

// A transport retry uses the original audio_uploads.request_id and leaves this
// row untouched. Deleting a recording does not reset the hourly allowance.
export const uploadQuota = pgTable("upload_quota", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  used: integer("used").notNull(),
  resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
});

// Outlives account deletion. No cascading user FK.
export const cleanupJobs = pgTable(
  "cleanup_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    backend: text("backend", { enum: ["local", "r2", "legacy"] }).notNull(),
    objectKey: text("object_key").notNull().unique(),
    attempts: integer("attempts").notNull().default(0),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).defaultNow().notNull(),
    leaseId: uuid("lease_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    reason: text("reason").notNull(),
  },
  (t) => [index("cleanup_due").on(t.nextRunAt, t.id)],
);

export const providerCalls = pgTable(
  "provider_calls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    operationId: uuid("operation_id").notNull(),
    stage: text("stage", { enum: ["generate", "transcribe", "feedback"] }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    elapsedMs: integer("elapsed_ms"),
    status: text("status").notNull().default("unknown"),
    units: integer("units"),
    model: text("model").notNull(),
  },
  (t) => [index("provider_period").on(t.startedAt, t.stage)],
);

export type Upload = typeof audioUploads.$inferSelect;
export type Backend = Upload["backend"];
