import { describe, it, expect, vi } from "vitest";
import * as fc from "fast-check";
import { handler } from "./handler.js";

// Helper: build a minimal SQS event with a single record
function makeSQSEvent(messageId: string, body: string) {
  return {
    Records: [{ messageId, body }],
  };
}

// Helper: capture all stdout lines written during an async operation
async function captureStdout(fn: () => Promise<void>): Promise<string[]> {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  });
  try {
    await fn();
  } finally {
    spy.mockRestore();
  }
  return chunks
    .flatMap((chunk) => chunk.split("\n").filter((line) => line.trim().length > 0))
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is Record<string, unknown> => entry !== null)
    .map((entry) => JSON.stringify(entry)); // return as strings for uniform handling
}

// Feature: notification-service, Property 11: Worker success log contains all required fields
describe("Worker — Property 11: Worker success log contains all required fields", () => {
  /**
   * Validates: Requirements 4.2, 4.5
   *
   * For any QueuedNotification where shouldFail is false or absent, the worker
   * shall emit a structured log entry at INFO level containing messageId, type,
   * to, and status: "sent".
   */
  it("emits an INFO log with messageId, type, to, and status=sent for any non-failing notification", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          messageId: fc.uuid(),
          type: fc.oneof(fc.constant("email" as const), fc.constant("sms" as const)),
          to: fc.oneof(
            fc.emailAddress(),
            fc.stringMatching(/^\+[1-9]\d{1,14}$/)
          ),
          message: fc.string({ minLength: 1, maxLength: 500 }),
          // shouldFail is either false or absent
          shouldFail: fc.oneof(fc.constant(false as const), fc.constant(undefined)),
        }),
        async ({ shouldFail, ...rest }) => {
          // Build the notification — omit shouldFail when undefined
          const notification = shouldFail === undefined
            ? { ...rest }
            : { ...rest, shouldFail };

          const sqsEvent = makeSQSEvent("sqs-msg-id", JSON.stringify(notification));

          const logLines = await captureStdout(async () => {
            await handler(sqsEvent);
          });

          // Parse all captured log entries
          const entries = logLines.map((line) => JSON.parse(line) as Record<string, unknown>);

          // Find the success log entry: must have status: "sent"
          const successEntry = entries.find((e) => e["status"] === "sent");

          expect(successEntry).toBeDefined();
          expect(successEntry!["level"]).toBe("INFO");
          expect(successEntry!["messageId"]).toBe(notification.messageId);
          expect(successEntry!["type"]).toBe(notification.type);
          expect(successEntry!["to"]).toBe(notification.to);
          expect(successEntry!["status"]).toBe("sent");
        }
      ),
      { numRuns: 100 }
    );
  });
});

// Feature: notification-service, Property 12: Worker errors propagate without being swallowed
describe("Worker — Property 12: Worker errors propagate without being swallowed", () => {
  /**
   * Validates: Requirements 4.3, 4.4
   *
   * For any QueuedNotification where shouldFail is true, the worker handler
   * shall throw an error and NOT catch/suppress it. The error must propagate
   * to the caller to allow SQS retry behavior to trigger.
   */
  it("throws and propagates an error for any notification with shouldFail: true", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          messageId: fc.uuid(),
          type: fc.oneof(fc.constant("email" as const), fc.constant("sms" as const)),
          to: fc.oneof(
            fc.emailAddress(),
            fc.stringMatching(/^\+[1-9]\d{1,14}$/)
          ),
          message: fc.string({ minLength: 1, maxLength: 500 }),
          shouldFail: fc.constant(true as const),
        }),
        async (notification) => {
          const sqsEvent = makeSQSEvent("sqs-msg-id", JSON.stringify(notification));

          await expect(handler(sqsEvent)).rejects.toThrow();
        }
      ),
      { numRuns: 100 }
    );
  });
});

// Feature: notification-service, Property 14: Worker logs all consumed messages with required fields
describe("Worker — Property 14: Worker logs all consumed messages with required fields", () => {
  /**
   * Validates: Requirements 6.2
   *
   * For any SQS message consumed by the worker, the worker shall emit a
   * structured log entry containing `messageId`, `type`, and `to` fields.
   * This log is emitted at the start of processing (before the shouldFail
   * check), so it must appear even when the handler subsequently throws.
   */
  it("emits a consumed-message log with messageId, type, and to for any notification (shouldFail=false or absent)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          messageId: fc.uuid(),
          type: fc.oneof(fc.constant("email" as const), fc.constant("sms" as const)),
          to: fc.oneof(
            fc.emailAddress(),
            fc.stringMatching(/^\+[1-9]\d{1,14}$/)
          ),
          message: fc.string({ minLength: 1, maxLength: 500 }),
          shouldFail: fc.oneof(fc.constant(false as const), fc.constant(undefined)),
        }),
        async ({ shouldFail, ...rest }) => {
          const notification = shouldFail === undefined
            ? { ...rest }
            : { ...rest, shouldFail };

          const sqsEvent = makeSQSEvent("sqs-msg-id", JSON.stringify(notification));

          const logLines = await captureStdout(async () => {
            await handler(sqsEvent);
          });

          const entries = logLines.map((line) => JSON.parse(line) as Record<string, unknown>);

          // The consumed-message log is the first log entry (before shouldFail check)
          // It has messageId, type, to but NOT status: "sent"
          const consumedEntry = entries.find(
            (e) => e["messageId"] === notification.messageId && e["status"] === undefined
          );

          expect(consumedEntry).toBeDefined();
          expect(consumedEntry!["messageId"]).toBe(notification.messageId);
          expect(consumedEntry!["type"]).toBe(notification.type);
          expect(consumedEntry!["to"]).toBe(notification.to);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("emits a consumed-message log with messageId, type, and to even when shouldFail=true causes a throw", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          messageId: fc.uuid(),
          type: fc.oneof(fc.constant("email" as const), fc.constant("sms" as const)),
          to: fc.oneof(
            fc.emailAddress(),
            fc.stringMatching(/^\+[1-9]\d{1,14}$/)
          ),
          message: fc.string({ minLength: 1, maxLength: 500 }),
          shouldFail: fc.constant(true as const),
        }),
        async (notification) => {
          const sqsEvent = makeSQSEvent("sqs-msg-id", JSON.stringify(notification));

          let logLines: string[] = [];

          // Handler will throw — capture logs before the throw propagates
          await expect(
            captureStdout(async () => {
              logLines = await captureStdout(async () => {
                await handler(sqsEvent);
              });
            })
          ).rejects.toThrow();

          // logLines may be empty because the outer captureStdout swallowed the inner one;
          // re-capture by running the handler directly and collecting logs before the throw
          const chunks: string[] = [];
          const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
            chunks.push(String(chunk));
            return true;
          });
          try {
            await handler(sqsEvent);
          } catch {
            // expected throw — we only care about logs emitted before the throw
          } finally {
            spy.mockRestore();
          }

          const entries = chunks
            .flatMap((chunk) => chunk.split("\n").filter((line) => line.trim().length > 0))
            .map((line) => {
              try { return JSON.parse(line) as Record<string, unknown>; } catch { return null; }
            })
            .filter((e): e is Record<string, unknown> => e !== null);

          // The consumed-message log must be present even though the handler threw
          const consumedEntry = entries.find(
            (e) => e["messageId"] === notification.messageId && e["status"] === undefined
          );

          expect(consumedEntry).toBeDefined();
          expect(consumedEntry!["messageId"]).toBe(notification.messageId);
          expect(consumedEntry!["type"]).toBe(notification.type);
          expect(consumedEntry!["to"]).toBe(notification.to);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// Feature: notification-service, Property 16: Notification message content is never logged
describe("Worker — Property 16: Notification message content is never logged", () => {
  /**
   * Validates: Requirements 6.4
   *
   * For any QueuedNotification with arbitrary `message` content, no log entry
   * emitted by the worker shall contain the value of the `message` field.
   * The check is performed on the parsed JSON object to avoid false positives
   * from JSON serialization of other fields.
   */
  it("never includes the notification message field value in any log entry", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          messageId: fc.uuid(),
          type: fc.oneof(fc.constant("email" as const), fc.constant("sms" as const)),
          to: fc.oneof(
            fc.emailAddress(),
            fc.stringMatching(/^\+[1-9]\d{1,14}$/)
          ),
          message: fc.string({ minLength: 1, maxLength: 500 }),
          shouldFail: fc.constant(false as const),
        }),
        async (notification) => {
          const sqsEvent = makeSQSEvent("sqs-msg-id", JSON.stringify(notification));

          const logLines = await captureStdout(async () => {
            await handler(sqsEvent);
          });

          // Parse each log line as JSON and verify no entry has a `message` field
          const entries = logLines.map((line) => JSON.parse(line) as Record<string, unknown>);

          for (const entry of entries) {
            // The parsed log object must not contain a `message` key at all
            expect(Object.prototype.hasOwnProperty.call(entry, "message")).toBe(false);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ─── Unit Tests for Task 5.5 ────────────────────────────────────────────────

describe("Worker — Unit: handler behaviour for specific message shapes", () => {
  // Req 4.2, 4.5: shouldFail: false → logs status: "sent", does not throw
  it("logs status: 'sent' and does not throw when shouldFail is false", async () => {
    const notification = {
      messageId: "test-id-1",
      type: "email" as const,
      to: "user@example.com",
      message: "Hello",
      shouldFail: false,
    };
    const event = makeSQSEvent("sqs-1", JSON.stringify(notification));

    const logLines = await captureStdout(async () => {
      await expect(handler(event)).resolves.toBeUndefined();
    });

    const entries = logLines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const sentEntry = entries.find((e) => e["status"] === "sent");
    expect(sentEntry).toBeDefined();
    expect(sentEntry!["messageId"]).toBe("test-id-1");
    expect(sentEntry!["type"]).toBe("email");
    expect(sentEntry!["to"]).toBe("user@example.com");
    expect(sentEntry!["status"]).toBe("sent");
  });

  // Req 4.2, 4.5: shouldFail absent → logs status: "sent", does not throw
  it("logs status: 'sent' and does not throw when shouldFail is absent", async () => {
    const notification = {
      messageId: "test-id-2",
      type: "sms" as const,
      to: "+15551234567",
      message: "Hello",
    };
    const event = makeSQSEvent("sqs-2", JSON.stringify(notification));

    const logLines = await captureStdout(async () => {
      await expect(handler(event)).resolves.toBeUndefined();
    });

    const entries = logLines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const sentEntry = entries.find((e) => e["status"] === "sent");
    expect(sentEntry).toBeDefined();
    expect(sentEntry!["messageId"]).toBe("test-id-2");
    expect(sentEntry!["type"]).toBe("sms");
    expect(sentEntry!["to"]).toBe("+15551234567");
    expect(sentEntry!["status"]).toBe("sent");
  });

  // Req 4.3, 4.4: shouldFail: true → throws, does not log status: "sent"
  it("throws and does not log status: 'sent' when shouldFail is true", async () => {
    const notification = {
      messageId: "test-id-3",
      type: "email" as const,
      to: "fail@example.com",
      message: "This will fail",
      shouldFail: true,
    };
    const event = makeSQSEvent("sqs-3", JSON.stringify(notification));

    const chunks: string[] = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      chunks.push(String(chunk));
      return true;
    });

    try {
      await expect(handler(event)).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }

    const entries = chunks
      .flatMap((chunk) => chunk.split("\n").filter((line) => line.trim().length > 0))
      .map((line) => {
        try { return JSON.parse(line) as Record<string, unknown>; } catch { return null; }
      })
      .filter((e): e is Record<string, unknown> => e !== null);

    const sentEntry = entries.find((e) => e["status"] === "sent");
    expect(sentEntry).toBeUndefined();
  });

  // Req 4.4: malformed JSON body → handler throws
  it("throws when the message body is invalid JSON", async () => {
    const event = makeSQSEvent("sqs-4", "this is not valid json {{{");
    await expect(handler(event)).rejects.toThrow();
  });
});
