import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as fc from "fast-check";
import { log } from "./logger";

describe("Structured Logger", () => {
  let stdoutSpy: ReturnType<typeof vi.spyOn>;
  let capturedOutput: string;

  beforeEach(() => {
    capturedOutput = "";
    stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      capturedOutput += typeof chunk === "string" ? chunk : chunk.toString();
      return true;
    });
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  function getLastLogEntry(): Record<string, unknown> {
    const lines = capturedOutput.trim().split("\n").filter(Boolean);
    const lastLine = lines[lines.length - 1];
    return JSON.parse(lastLine);
  }

  // ─── Property 15 ────────────────────────────────────────────────────────────
  // Feature: notification-service, Property 15: Error logs always include the error message
  describe("Property 15: Error logs always include the error message", () => {
    it("always includes an `error` field with the Error's message string", () => {
      // Validates: Requirements 6.3
      fc.assert(
        fc.property(
          fc.string({ minLength: 1 }),
          (errorMessage) => {
            capturedOutput = "";
            const err = new Error(errorMessage);
            log("ERROR", { error: err });

            const entry = getLastLogEntry();
            expect(entry).toHaveProperty("error");
            expect(entry["error"]).toBe(errorMessage);
          }
        ),
        { numRuns: 100 }
      );
    });

    it("preserves the error message string when error is already a string", () => {
      // Validates: Requirements 6.3
      fc.assert(
        fc.property(
          fc.string({ minLength: 1 }),
          (errorMessage) => {
            capturedOutput = "";
            log("ERROR", { error: errorMessage });

            const entry = getLastLogEntry();
            expect(entry).toHaveProperty("error");
            expect(entry["error"]).toBe(errorMessage);
          }
        ),
        { numRuns: 100 }
      );
    });

    it("includes error field alongside other arbitrary fields", () => {
      // Validates: Requirements 6.3
      fc.assert(
        fc.property(
          fc.string({ minLength: 1 }),
          fc.string({ minLength: 1 }),
          (errorMessage, requestId) => {
            capturedOutput = "";
            const err = new Error(errorMessage);
            log("ERROR", { error: err, requestId });

            const entry = getLastLogEntry();
            expect(entry).toHaveProperty("error");
            expect(entry["error"]).toBe(errorMessage);
          }
        ),
        { numRuns: 100 }
      );
    });
  });

  // ─── Property 16 ────────────────────────────────────────────────────────────
  // Feature: notification-service, Property 16: Notification message content is never logged
  describe("Property 16: Notification message content is never logged", () => {
    it("never includes the `message` field value in any log entry", () => {
      // Validates: Requirements 6.4
      fc.assert(
        fc.property(
          fc.string({ minLength: 1 }),
          fc.oneof(
            fc.constant("INFO" as const),
            fc.constant("WARN" as const),
            fc.constant("ERROR" as const)
          ),
          (messageContent, level) => {
            capturedOutput = "";
            log(level, { message: messageContent, messageId: "test-id" });

            // The parsed entry must not have a `message` key
            const entry = getLastLogEntry();
            expect(entry).not.toHaveProperty("message");
          }
        ),
        { numRuns: 100 }
      );
    });

    it("never leaks message content even when combined with other fields", () => {
      // Validates: Requirements 6.4
      fc.assert(
        fc.property(
          fc.string({ minLength: 1 }),
          fc.string({ minLength: 1 }),
          (messageContent, to) => {
            capturedOutput = "";
            log("INFO", {
              message: messageContent,
              messageId: "uuid-123",
              type: "email",
              to,
              status: "sent",
            });

            // The parsed entry must not have a `message` key — this is the
            // definitive check that the notification body was excluded.
            const entry = getLastLogEntry();
            expect(entry).not.toHaveProperty("message");
          }
        ),
        { numRuns: 100 }
      );
    });

    it("never leaks message content regardless of special characters", () => {
      // Validates: Requirements 6.4
      fc.assert(
        fc.property(
          // Use unicode strings that could appear in JSON serialization
          fc.fullUnicodeString({ minLength: 1 }),
          (messageContent) => {
            capturedOutput = "";
            log("INFO", { message: messageContent });

            const entry = getLastLogEntry();
            expect(entry).not.toHaveProperty("message");
          }
        ),
        { numRuns: 100 }
      );
    });
  });

  // ─── Baseline unit tests ─────────────────────────────────────────────────────
  describe("baseline: level and timestamp always present", () => {
    it("always includes level and timestamp in every entry", () => {
      log("INFO", { foo: "bar" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("level", "INFO");
      expect(entry).toHaveProperty("timestamp");
      expect(typeof entry["timestamp"]).toBe("string");
      // ISO 8601 check
      expect(() => new Date(entry["timestamp"] as string).toISOString()).not.toThrow();
    });
  });

  // ─── Unit tests (task 1.2) ───────────────────────────────────────────────────
  describe("unit: level field is always present and correct", () => {
    it("includes level=INFO when called with INFO", () => {
      log("INFO", { requestId: "req-1" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("level", "INFO");
    });

    it("includes level=WARN when called with WARN", () => {
      log("WARN", { requestId: "req-2" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("level", "WARN");
    });

    it("includes level=ERROR when called with ERROR", () => {
      log("ERROR", { requestId: "req-3" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("level", "ERROR");
    });
  });

  describe("unit: timestamp is always a valid ISO 8601 string", () => {
    it("includes a timestamp parseable by new Date() for INFO", () => {
      log("INFO", { messageId: "msg-1" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("timestamp");
      expect(typeof entry["timestamp"]).toBe("string");
      const parsed = new Date(entry["timestamp"] as string);
      expect(parsed.toISOString()).toBe(entry["timestamp"]);
    });

    it("includes a timestamp parseable by new Date() for WARN", () => {
      log("WARN", { messageId: "msg-2" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("timestamp");
      const parsed = new Date(entry["timestamp"] as string);
      expect(parsed.toISOString()).toBe(entry["timestamp"]);
    });

    it("includes a timestamp parseable by new Date() for ERROR", () => {
      log("ERROR", { messageId: "msg-3" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("timestamp");
      const parsed = new Date(entry["timestamp"] as string);
      expect(parsed.toISOString()).toBe(entry["timestamp"]);
    });
  });

  describe("unit: message field (notification body) is excluded from log output", () => {
    it("excludes the message field when logging at INFO level", () => {
      log("INFO", { message: "Hello, this is the notification body", messageId: "uuid-abc" });
      const entry = getLastLogEntry();
      expect(entry).not.toHaveProperty("message");
    });

    it("excludes the message field when logging at WARN level", () => {
      log("WARN", { message: "Sensitive notification content", to: "+15551234567" });
      const entry = getLastLogEntry();
      expect(entry).not.toHaveProperty("message");
    });

    it("excludes the message field when logging at ERROR level", () => {
      log("ERROR", { message: "Sensitive notification content", error: "delivery failed" });
      const entry = getLastLogEntry();
      expect(entry).not.toHaveProperty("message");
    });

    it("still includes other fields when message is excluded", () => {
      log("INFO", {
        message: "notification body",
        messageId: "uuid-xyz",
        type: "email",
        to: "user@example.com",
        status: "sent",
      });
      const entry = getLastLogEntry();
      expect(entry).not.toHaveProperty("message");
      expect(entry).toHaveProperty("messageId", "uuid-xyz");
      expect(entry).toHaveProperty("type", "email");
      expect(entry).toHaveProperty("to", "user@example.com");
      expect(entry).toHaveProperty("status", "sent");
    });
  });

  describe("unit: other fields passed to log are included in output", () => {
    it("includes arbitrary fields alongside level and timestamp", () => {
      log("INFO", { path: "/notify", method: "POST", requestId: "req-abc" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("path", "/notify");
      expect(entry).toHaveProperty("method", "POST");
      expect(entry).toHaveProperty("requestId", "req-abc");
    });

    it("includes messageId, type, to, and status for a worker success log", () => {
      log("INFO", {
        messageId: "uuid-123",
        type: "sms",
        to: "+15559876543",
        status: "sent",
      });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("messageId", "uuid-123");
      expect(entry).toHaveProperty("type", "sms");
      expect(entry).toHaveProperty("to", "+15559876543");
      expect(entry).toHaveProperty("status", "sent");
    });

    it("includes error field as a string when an Error object is passed (req 6.3)", () => {
      log("ERROR", { error: new Error("queue unavailable"), requestId: "req-err" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("error", "queue unavailable");
      expect(entry).toHaveProperty("requestId", "req-err");
    });

    it("includes error field as-is when a string is passed (req 6.3)", () => {
      log("ERROR", { error: "something went wrong", messageId: "uuid-456" });
      const entry = getLastLogEntry();
      expect(entry).toHaveProperty("error", "something went wrong");
      expect(entry).toHaveProperty("messageId", "uuid-456");
    });
  });
});
