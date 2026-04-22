import { describe, it, expect, vi, beforeEach } from "vitest";
import * as fc from "fast-check";

// Mock the SQSClient before importing the handler so the module-level
// `new SQSClient({})` picks up the mock.
vi.mock("@aws-sdk/client-sqs", () => {
  const sendMock = vi.fn().mockResolvedValue({});
  const SQSClient = vi.fn().mockImplementation(() => ({ send: sendMock }));
  const SendMessageCommand = vi.fn().mockImplementation((input) => input);
  return { SQSClient, SendMessageCommand, __sendMock: sendMock };
});

import { handler } from "./handler.js";

// Helper: build a minimal API Gateway Proxy event
function makeEvent(body: string | null): Parameters<typeof handler>[0] {
  return {
    path: "/notify",
    httpMethod: "POST",
    body,
    requestContext: { requestId: "test-request-id" },
  };
}

// Feature: notification-service, Property 1: Invalid JSON always produces a 400 response
describe("API Handler — Property 1: Invalid JSON always produces a 400 response", () => {
  /**
   * Validates: Requirements 1.3
   *
   * For any string that is NOT valid JSON, the handler must return:
   *   - statusCode: 400
   *   - body.status: "error"
   *   - body.errors: array containing at least one entry with field === "body"
   */
  it("returns 400 with body-field error for any non-JSON string", async () => {
    await fc.assert(
      fc.asyncProperty(
        // Generate arbitrary strings that are NOT valid JSON
        fc.string().filter((s) => {
          try {
            JSON.parse(s);
            return false;
          } catch {
            return true;
          }
        }),
        async (invalidJson) => {
          const result = await handler(makeEvent(invalidJson));

          expect(result.statusCode).toBe(400);

          const parsed = JSON.parse(result.body);
          expect(parsed.status).toBe("error");
          expect(Array.isArray(parsed.errors)).toBe(true);

          const bodyFieldErrors = parsed.errors.filter(
            (e: { field: string }) => e.field === "body"
          );
          expect(bodyFieldErrors.length).toBeGreaterThan(0);
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * Validates: Requirements 1.3
   *
   * Exact response shape check: the error message must be exactly
   * "Request body must be valid JSON".
   */
  it("returns the exact error message for a known invalid JSON string", async () => {
    const result = await handler(makeEvent("not valid json {{{"));

    expect(result.statusCode).toBe(400);

    const parsed = JSON.parse(result.body);
    expect(parsed).toEqual({
      status: "error",
      errors: [{ field: "body", message: "Request body must be valid JSON" }],
    });
  });

  /**
   * Validates: Requirements 1.3
   *
   * null body (missing body) is treated as invalid JSON and must also
   * produce a 400 with a body-field error.
   */
  it("returns 400 with body-field error when body is null", async () => {
    const result = await handler(makeEvent(null));

    expect(result.statusCode).toBe(400);

    const parsed = JSON.parse(result.body);
    expect(parsed.status).toBe("error");
    const bodyFieldErrors = parsed.errors.filter(
      (e: { field: string }) => e.field === "body"
    );
    expect(bodyFieldErrors.length).toBeGreaterThan(0);
  });
});

// Feature: notification-service, Property 9: All accepted messageIds are unique
describe("API Handler — Property 9: All accepted messageIds are unique", () => {
  /**
   * Validates: Requirements 3.1
   *
   * For any N valid notification requests processed by the handler, all N
   * returned messageId values shall be distinct (no duplicates).
   */

  beforeEach(async () => {
    const sqsMod = await import("@aws-sdk/client-sqs");
    const sendMock = (sqsMod as unknown as { __sendMock: ReturnType<typeof vi.fn> }).__sendMock;
    sendMock.mockResolvedValue({});
  });

  it("returns distinct messageIds for N concurrent valid requests", async () => {
    const fixedBody = JSON.stringify({
      type: "email",
      to: "test@example.com",
      message: "Hello, world!",
    });

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 2, max: 20 }),
        async (n) => {
          const results = await Promise.all(
            Array.from({ length: n }, () => handler(makeEvent(fixedBody)))
          );

          const messageIds = results.map((r) => {
            const body = JSON.parse(r.body);
            expect(r.statusCode).toBe(202);
            expect(body.status).toBe("accepted");
            return body.messageId as string;
          });

          const uniqueIds = new Set(messageIds);
          expect(uniqueIds.size).toBe(n);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// Feature: notification-service, Property 8: Valid requests always produce a 202 response with a messageId
describe("API Handler — Property 8: Valid requests always produce a 202 response with a messageId", () => {
  /**
   * Validates: Requirements 3.3
   *
   * For any NotificationRequest passing all validation rules, when SQS send succeeds,
   * the handler shall return HTTP 202 with { status: "accepted", messageId: <non-empty string> }.
   */

  beforeEach(async () => {
    // Ensure SQS send mock resolves successfully for all tests in this suite
    const sqsMod = await import("@aws-sdk/client-sqs");
    const sendMock = (sqsMod as unknown as { __sendMock: ReturnType<typeof vi.fn> }).__sendMock;
    sendMock.mockResolvedValue({});
  });

  it("returns 202 with accepted status and non-empty messageId for any valid email request", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          type: fc.constant("email" as const),
          to: fc.emailAddress(),
          message: fc.string({ minLength: 1, maxLength: 500 }),
        }),
        async (validRequest) => {
          const result = await handler(makeEvent(JSON.stringify(validRequest)));

          expect(result.statusCode).toBe(202);

          const body = JSON.parse(result.body);
          expect(body.status).toBe("accepted");
          expect(typeof body.messageId).toBe("string");
          expect(body.messageId.length).toBeGreaterThan(0);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("returns 202 with accepted status and non-empty messageId for any valid sms request", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          type: fc.constant("sms" as const),
          to: fc.stringMatching(/^\+[1-9]\d{1,14}$/),
          message: fc.string({ minLength: 1, maxLength: 500 }),
        }),
        async (validRequest) => {
          const result = await handler(makeEvent(JSON.stringify(validRequest)));

          expect(result.statusCode).toBe(202);

          const body = JSON.parse(result.body);
          expect(body.status).toBe("accepted");
          expect(typeof body.messageId).toBe("string");
          expect(body.messageId.length).toBeGreaterThan(0);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// Feature: notification-service, Property 10: SQS payload contains all required fields
describe("API Handler — Property 10: SQS payload contains all required fields", () => {
  /**
   * Validates: Requirements 3.2
   *
   * For any valid NotificationRequest, the message published to the Main Queue
   * shall contain messageId, type, to, message, and (if provided) shouldFail —
   * with values matching the original request.
   */

  let sendMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const sqsMod = await import("@aws-sdk/client-sqs");
    sendMock = (sqsMod as unknown as { __sendMock: ReturnType<typeof vi.fn> }).__sendMock;
    sendMock.mockClear();
    sendMock.mockResolvedValue({});
  });

  it("SQS MessageBody contains type, to, message, and messageId matching the request (email)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          type: fc.constant("email" as const),
          to: fc.emailAddress(),
          message: fc.string({ minLength: 1, maxLength: 500 }),
        }),
        async (validRequest) => {
          sendMock.mockClear();

          const result = await handler(makeEvent(JSON.stringify(validRequest)));
          expect(result.statusCode).toBe(202);

          const responseBody = JSON.parse(result.body);
          const returnedMessageId: string = responseBody.messageId;

          // The SendMessageCommand mock returns its input directly,
          // so sendMock was called with that input object as the first argument.
          expect(sendMock.mock.calls.length).toBe(1);
          const commandInput = sendMock.mock.calls[0][0] as {
            QueueUrl: string | undefined;
            MessageBody: string;
          };

          const sqsPayload = JSON.parse(commandInput.MessageBody) as {
            messageId: string;
            type: string;
            to: string;
            message: string;
            shouldFail?: boolean;
          };

          expect(sqsPayload.messageId).toBe(returnedMessageId);
          expect(sqsPayload.type).toBe(validRequest.type);
          expect(sqsPayload.to).toBe(validRequest.to);
          expect(sqsPayload.message).toBe(validRequest.message);
          // shouldFail was not provided — must not appear in payload
          expect("shouldFail" in sqsPayload).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("SQS MessageBody contains type, to, message, and messageId matching the request (sms)", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          type: fc.constant("sms" as const),
          to: fc.stringMatching(/^\+[1-9]\d{1,14}$/),
          message: fc.string({ minLength: 1, maxLength: 500 }),
        }),
        async (validRequest) => {
          sendMock.mockClear();

          const result = await handler(makeEvent(JSON.stringify(validRequest)));
          expect(result.statusCode).toBe(202);

          const responseBody = JSON.parse(result.body);
          const returnedMessageId: string = responseBody.messageId;

          expect(sendMock.mock.calls.length).toBe(1);
          const commandInput = sendMock.mock.calls[0][0] as {
            QueueUrl: string | undefined;
            MessageBody: string;
          };

          const sqsPayload = JSON.parse(commandInput.MessageBody) as {
            messageId: string;
            type: string;
            to: string;
            message: string;
            shouldFail?: boolean;
          };

          expect(sqsPayload.messageId).toBe(returnedMessageId);
          expect(sqsPayload.type).toBe(validRequest.type);
          expect(sqsPayload.to).toBe(validRequest.to);
          expect(sqsPayload.message).toBe(validRequest.message);
          expect("shouldFail" in sqsPayload).toBe(false);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("SQS MessageBody includes shouldFail when provided in the request", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          type: fc.oneof(fc.constant("email" as const), fc.constant("sms" as const)),
          to: fc.oneof(
            fc.emailAddress(),
            fc.stringMatching(/^\+[1-9]\d{1,14}$/)
          ),
          message: fc.string({ minLength: 1, maxLength: 500 }),
          shouldFail: fc.boolean(),
        }).filter((req) =>
          // Keep only type/to combinations that are valid
          (req.type === "email" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(req.to)) ||
          (req.type === "sms" && /^\+[1-9]\d{1,14}$/.test(req.to))
        ),
        async (validRequest) => {
          sendMock.mockClear();

          const result = await handler(makeEvent(JSON.stringify(validRequest)));
          expect(result.statusCode).toBe(202);

          const responseBody = JSON.parse(result.body);
          const returnedMessageId: string = responseBody.messageId;

          expect(sendMock.mock.calls.length).toBe(1);
          const commandInput = sendMock.mock.calls[0][0] as {
            QueueUrl: string | undefined;
            MessageBody: string;
          };

          const sqsPayload = JSON.parse(commandInput.MessageBody) as {
            messageId: string;
            type: string;
            to: string;
            message: string;
            shouldFail?: boolean;
          };

          expect(sqsPayload.messageId).toBe(returnedMessageId);
          expect(sqsPayload.type).toBe(validRequest.type);
          expect(sqsPayload.to).toBe(validRequest.to);
          expect(sqsPayload.message).toBe(validRequest.message);
          // shouldFail was explicitly provided — must be present with matching value
          expect("shouldFail" in sqsPayload).toBe(true);
          expect(sqsPayload.shouldFail).toBe(validRequest.shouldFail);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// Feature: notification-service, Property 13: API handler logs all inbound requests with required fields
describe("API Handler — Property 13: API handler logs all inbound requests with required fields", () => {
  /**
   * Validates: Requirements 6.1
   *
   * For any inbound request, the handler shall emit a structured log entry
   * containing `path`, `method`, and `requestId` fields matching the input.
   * This logging occurs at the start of every request, regardless of whether
   * the request succeeds or fails.
   */
  it("emits a structured log entry with path, method, and requestId for any inbound request", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          path: fc.string({ minLength: 1, maxLength: 100 }).map((s) => "/" + s.replace(/\//g, "")),
          method: fc.oneof(
            fc.constant("GET"),
            fc.constant("POST"),
            fc.constant("PUT"),
            fc.constant("DELETE"),
            fc.constant("PATCH"),
          ),
          requestId: fc.string({ minLength: 1, maxLength: 64 }),
        }),
        async ({ path, method, requestId }) => {
          const capturedChunks: string[] = [];
          const stdoutSpy = vi
            .spyOn(process.stdout, "write")
            .mockImplementation((chunk: unknown) => {
              capturedChunks.push(String(chunk));
              return true;
            });

          try {
            await handler({
              path,
              httpMethod: method,
              body: null, // body doesn't matter — logging happens before body parsing
              requestContext: { requestId },
            });
          } finally {
            stdoutSpy.mockRestore();
          }

          // At least one log line must have been written
          expect(capturedChunks.length).toBeGreaterThan(0);

          // Parse all captured lines as JSON and find the request log entry
          const logEntries = capturedChunks
            .flatMap((chunk) => chunk.split("\n").filter((line) => line.trim().length > 0))
            .map((line) => {
              try {
                return JSON.parse(line) as Record<string, unknown>;
              } catch {
                return null;
              }
            })
            .filter((entry): entry is Record<string, unknown> => entry !== null);

          // Find the entry that contains path, method, and requestId
          const requestLogEntry = logEntries.find(
            (entry) =>
              entry["path"] !== undefined &&
              entry["method"] !== undefined &&
              entry["requestId"] !== undefined
          );

          expect(requestLogEntry).toBeDefined();
          expect(requestLogEntry!["path"]).toBe(path);
          expect(requestLogEntry!["method"]).toBe(method);
          expect(requestLogEntry!["requestId"]).toBe(requestId);
        }
      ),
      { numRuns: 100 }
    );
  });
});

// ─── Unit Tests (Task 3.6) ────────────────────────────────────────────────────

describe("API Handler — Unit: 400 for invalid JSON body", () => {
  /**
   * Validates: Requirements 1.3
   *
   * Exact response shape: statusCode 400 with the precise error body.
   */
  it("returns 400 with exact error shape when body is not valid JSON", async () => {
    const result = await handler(makeEvent("{bad json"));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [{ field: "body", message: "Request body must be valid JSON" }],
    });
  });

  it("returns 400 with exact error shape when body is null", async () => {
    const result = await handler(makeEvent(null));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [{ field: "body", message: "Request body must be valid JSON" }],
    });
  });
});

describe("API Handler — Unit: 400 for validation failures", () => {
  /**
   * Validates: Requirements 2.7
   *
   * Exact error array for known invalid payloads.
   */
  it("returns 400 with exact errors when type is missing", async () => {
    const result = await handler(
      makeEvent(JSON.stringify({ to: "test@example.com", message: "Hello" }))
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [{ field: "type", message: "type is required" }],
    });
  });

  it("returns 400 with exact errors when type is invalid", async () => {
    const result = await handler(
      makeEvent(
        JSON.stringify({ type: "fax", to: "test@example.com", message: "Hello" })
      )
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [{ field: "type", message: 'type must be "email" or "sms"' }],
    });
  });

  it("returns 400 with exact errors when email address is invalid", async () => {
    const result = await handler(
      makeEvent(
        JSON.stringify({ type: "email", to: "not-an-email", message: "Hello" })
      )
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [{ field: "to", message: "to must be a valid email address" }],
    });
  });

  it("returns 400 with exact errors when phone number is invalid for sms", async () => {
    const result = await handler(
      makeEvent(
        JSON.stringify({ type: "sms", to: "5551234567", message: "Hello" })
      )
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [{ field: "to", message: "to must be a valid E.164 phone number" }],
    });
  });

  it("returns 400 with exact errors when message is missing", async () => {
    const result = await handler(
      makeEvent(JSON.stringify({ type: "email", to: "test@example.com" }))
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [{ field: "message", message: "message is required" }],
    });
  });

  it("returns 400 collecting all errors when multiple fields are invalid", async () => {
    const result = await handler(makeEvent(JSON.stringify({})));

    expect(result.statusCode).toBe(400);
    const body = JSON.parse(result.body);
    expect(body.status).toBe("error");
    // type, to, and message are all missing — all three errors must be present
    const fields = body.errors.map((e: { field: string }) => e.field);
    expect(fields).toContain("type");
    expect(fields).toContain("to");
    expect(fields).toContain("message");
  });
});

describe("API Handler — Unit: 202 for valid requests", () => {
  /**
   * Validates: Requirements 3.3
   *
   * Exact response shape for a valid email request and a valid SMS request.
   */

  beforeEach(async () => {
    const sqsMod = await import("@aws-sdk/client-sqs");
    const sendMock = (sqsMod as unknown as { __sendMock: ReturnType<typeof vi.fn> }).__sendMock;
    sendMock.mockResolvedValue({});
  });

  it("returns 202 with accepted status and a messageId for a valid email request", async () => {
    const result = await handler(
      makeEvent(
        JSON.stringify({
          type: "email",
          to: "user@example.com",
          message: "Your verification code is 123456",
        })
      )
    );

    expect(result.statusCode).toBe(202);
    const body = JSON.parse(result.body);
    expect(body.status).toBe("accepted");
    expect(typeof body.messageId).toBe("string");
    expect(body.messageId.length).toBeGreaterThan(0);
    // Ensure no extra unexpected keys
    expect(Object.keys(body).sort()).toEqual(["messageId", "status"]);
  });

  it("returns 202 with accepted status and a messageId for a valid SMS request", async () => {
    const result = await handler(
      makeEvent(
        JSON.stringify({
          type: "sms",
          to: "+15551234567",
          message: "Your OTP is 987654",
        })
      )
    );

    expect(result.statusCode).toBe(202);
    const body = JSON.parse(result.body);
    expect(body.status).toBe("accepted");
    expect(typeof body.messageId).toBe("string");
    expect(body.messageId.length).toBeGreaterThan(0);
    expect(Object.keys(body).sort()).toEqual(["messageId", "status"]);
  });
});

describe("API Handler — Unit: 500 when SQSClient.send throws", () => {
  /**
   * Validates: Requirements 3.4
   *
   * Exact response shape when SQS is unavailable.
   */

  it("returns 500 with exact error shape when SQS send throws", async () => {
    const sqsMod = await import("@aws-sdk/client-sqs");
    const sendMock = (sqsMod as unknown as { __sendMock: ReturnType<typeof vi.fn> }).__sendMock;
    sendMock.mockRejectedValueOnce(new Error("SQS unavailable"));

    const result = await handler(
      makeEvent(
        JSON.stringify({
          type: "email",
          to: "user@example.com",
          message: "Hello",
        })
      )
    );

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body)).toEqual({
      status: "error",
      errors: [
        { field: "queue", message: "Failed to enqueue notification request" },
      ],
    });
  });
});
