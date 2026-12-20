import { describe, expect, it } from "vitest";

import {
  extensionFor,
  MAX_AUDIO_BYTES,
  MAX_DURATION_MS,
  uploadCompleteSchema,
  uploadRequestSchema,
} from "@/lib/upload-validation";

describe("uploadRequestSchema", () => {
  it("accepts a valid upload request", () => {
    const result = uploadRequestSchema.parse({
      requestId: "1871a162-adca-48ac-8888-030892183618",
      revision: 0,
      exerciseId: 1,
      contentType: "audio/webm",
      sizeBytes: 1_000,
    });
    expect(result.sizeBytes).toBe(1_000);
  });

  it("accepts ogg and mp4 content types", () => {
    expect(
      uploadRequestSchema.parse({
        requestId: "1871a162-adca-48ac-8888-030892183618",
        revision: 0,
        exerciseId: 1,
        contentType: "audio/ogg; codecs=opus",
        sizeBytes: 1000,
      }).contentType,
    ).toContain("audio/ogg");
    expect(
      uploadRequestSchema.parse({
        requestId: "1871a162-adca-48ac-8888-030892183618",
        revision: 0,
        exerciseId: 1,
        contentType: "audio/mp4",
        sizeBytes: 1000,
      }).contentType,
    ).toBe("audio/mp4");
  });

  it("rejects non-audio content types", () => {
    expect(
      uploadRequestSchema.safeParse({
        requestId: "1871a162-adca-48ac-8888-030892183618",
        revision: 0,
        exerciseId: 1,
        contentType: "video/mp4",
        sizeBytes: 1000,
      }).success,
    ).toBe(false);
    expect(
      uploadRequestSchema.safeParse({
        requestId: "1871a162-adca-48ac-8888-030892183618",
        revision: 0,
        exerciseId: 1,
        contentType: "application/octet-stream",
        sizeBytes: 1000,
      }).success,
    ).toBe(false);
  });

  it("rejects oversized uploads", () => {
    expect(
      uploadRequestSchema.safeParse({
        requestId: "1871a162-adca-48ac-8888-030892183618",
        revision: 0,
        exerciseId: 1,
        contentType: "audio/webm",
        sizeBytes: MAX_AUDIO_BYTES + 1,
      }).success,
    ).toBe(false);
  });

  it("rejects a non-positive exercise id", () => {
    expect(
      uploadRequestSchema.safeParse({
        requestId: "1871a162-adca-48ac-8888-030892183618",
        revision: 0,
        exerciseId: 0,
        contentType: "audio/webm",
        sizeBytes: 1000,
      }).success,
    ).toBe(false);
  });
});

describe("uploadCompleteSchema", () => {
  const body = { uploadId: "1871a162-adca-48ac-8888-030892183618", exerciseId: 1, durationMs: 5000 };
  it("accepts an opaque authorization id", () =>
    expect(uploadCompleteSchema.safeParse(body).success).toBe(true));
  it.each([999, MAX_DURATION_MS + 1])("rejects invalid duration %d", (durationMs) => {
    expect(uploadCompleteSchema.safeParse({ ...body, durationMs }).success).toBe(false);
  });
  it("does not trust client object paths", () =>
    expect(uploadCompleteSchema.safeParse({ ...body, objectKey: "x" }).success).toBe(false));
});

describe("extensionFor", () => {
  it("maps content types to file extensions", () => {
    expect(extensionFor("audio/ogg; codecs=opus")).toBe("ogg");
    expect(extensionFor("audio/mp4")).toBe("m4a");
    expect(extensionFor("audio/webm")).toBe("webm");
  });
});
