# Design Document: Notification Service

## Overview

The Notification Service is an asynchronous notification dispatch system built on AWS serverless infrastructure. Clients submit notification requests (email or SMS) via a REST API; the API validates and enqueues them; a background worker consumes the queue and simulates delivery via structured logging. Failed messages are retried up to three times before landing in a Dead Letter Queue (DLQ).

The system is intentionally decoupled: the API handler never sends notifications directly. This keeps the API fast and resilient to downstream failures, while the worker handles delivery concerns independently.

### Key Design Goals

- **Decoupling**: API and worker communicate only through SQS — no direct invocation.
- **Resilience**: SQS retry + DLQ ensures no message is silently lost.
- **Observability**: Structured JSON logs from both Lambda functions enable CloudWatch querying.
- **Reproducibility**: All infrastructure is defined in AWS CDK.

---

## Architecture

```mermaid
sequenceDiagram
    participant Client
    participant APIGW as API Gateway
    participant API as API Handler (Lambda)
    participant SQS as Main Queue (SQS)
    participant Worker as Worker (Lambda)
    participant DLQ as Dead Letter Queue (SQS)

    Client->>APIGW: POST /notify
    APIGW->>API: Invoke Lambda
    API->>API: Parse & Validate Request
    alt Validation Fails
        API-->>Client: 400 Bad Request
    else Validation Passes
        API->>SQS: SendMessage (messageId + payload)
        alt SQS Available
            SQS-->>API: MessageId confirmed
            API-->>Client: 202 Accepted { messageId }
        else SQS Unavailable
            API-->>Client: 500 Internal Server Error
        end
    end

    SQS->>Worker: Trigger Lambda (batch)
    alt shouldFail = false / absent
        Worker->>Worker: Log structured JSON (status: sent)
    else shouldFail = true
        Worker->>Worker: Throw Error
        Worker-->>SQS: Message returned (retry)
        Note over SQS,DLQ: After 3 failures → DLQ
        SQS->>DLQ: Move message
    end
```

### Component Topology

```
┌─────────────┐     POST /notify     ┌──────────────────┐
│   Client    │ ──────────────────▶  │   API Gateway    │
└─────────────┘                      └────────┬─────────┘
                                              │ invoke
                                     ┌────────▼─────────┐
                                     │  API Handler     │
                                     │  (Lambda /api)   │
                                     └────────┬─────────┘
                                              │ SendMessage
                                     ┌────────▼─────────┐
                                     │   Main Queue     │
                                     │     (SQS)        │
                                     └────────┬─────────┘
                                              │ trigger (event source)
                                     ┌────────▼─────────┐
                                     │     Worker       │
                                     │  (Lambda /worker)│
                                     └──────────────────┘
                                              │ after 3 failures
                                     ┌────────▼─────────┐
                                     │      DLQ         │
                                     │     (SQS)        │
                                     └──────────────────┘
```

---

## Components and Interfaces

### 1. API Handler (`/api`)

**Responsibility**: Accept HTTP requests, validate payloads, enqueue valid requests.

**Entry point**: `api/handler.ts` — exports a Lambda handler function compatible with API Gateway Proxy integration.

**Internal flow**:
1. Parse `event.body` as JSON; return 400 on parse failure.
2. Pass parsed object to `Validator`.
3. If validation errors exist, return 400 with collected errors.
4. Generate a `messageId` (UUID v4).
5. Send message to SQS Main Queue via AWS SDK `SQSClient`.
6. Return 202 with `{ status: "accepted", messageId }`.
7. On SQS send failure, return 500.

**Environment variables**:
- `QUEUE_URL` — URL of the Main Queue.

**HTTP interface**:

| Method | Path      | Request Body          | Success Response         | Error Response |
|--------|-----------|-----------------------|--------------------------|----------------|
| POST   | /notify   | `NotificationRequest` | 202 `AcceptedResponse`   | 400 / 500      |

---

### 2. Validator (`/api/validator.ts`)

**Responsibility**: Validate all fields of a `NotificationRequest` and collect all errors.

**Interface**:
```typescript
function validate(input: unknown): ValidationResult
```

Where:
```typescript
type ValidationResult =
  | { valid: true }
  | { valid: false; errors: FieldError[] }
```

**Validation rules** (all errors collected before returning):
- `type`: required, must be `"email"` or `"sms"`.
- `to`: required; if `type === "email"` must match email regex; if `type === "sms"` must match E.164 regex (`^\+[1-9]\d{1,14}$`).
- `message`: required, non-empty string, max 500 characters.
- `shouldFail`: optional; if present must be a boolean.

---

### 3. Worker (`/worker`)

**Responsibility**: Consume SQS messages and simulate notification delivery.

**Entry point**: `worker/handler.ts` — exports a Lambda handler function compatible with SQS event source mapping.

**Internal flow** (per message in batch):
1. Parse message body as `QueuedNotification`.
2. Log structured entry with `messageId`, `type`, `to`.
3. If `shouldFail === true`, throw an `Error` — do **not** catch it.
4. Otherwise, log `{ messageId, type, to, status: "sent" }` at INFO level.

**Error propagation**: Errors must not be swallowed. Throwing causes SQS to treat the message as failed and retry it (up to `maxReceiveCount`).

---

### 4. Structured Logger (`/shared/logger.ts`)

**Responsibility**: Emit JSON log entries to stdout (CloudWatch picks these up automatically).

**Interface**:
```typescript
function log(level: "INFO" | "WARN" | "ERROR", fields: Record<string, unknown>): void
```

**Rules**:
- Always serializes to a single-line JSON object.
- Includes `level` and `timestamp` (ISO 8601) in every entry.
- Never logs the `message` field content (notification body) to avoid sensitive data exposure.
- Includes `error` field (error message string) when logging errors.

---

### 5. Infrastructure (`/infra`)

**Responsibility**: Define all AWS resources as CDK constructs in a single stack.

**Stack contents**:
- `DeadLetterQueue` — SQS queue, 14-day retention.
- `MainQueue` — SQS queue with `deadLetterQueue: { queue: dlq, maxReceiveCount: 3 }`.
- `ApiHandlerFunction` — Node.js Lambda, env var `QUEUE_URL`, granted `sqs:SendMessage` on Main Queue.
- `WorkerFunction` — Node.js Lambda, `SqsEventSource` from Main Queue.
- `RestApi` — API Gateway with `POST /notify` → `ApiHandlerFunction`.

---

## Data Models

### `NotificationRequest` (API input)

```typescript
interface NotificationRequest {
  type: "email" | "sms";
  to: string;
  message: string;
  shouldFail?: boolean;
}
```

### `QueuedNotification` (SQS message body)

```typescript
interface QueuedNotification {
  messageId: string;   // UUID v4 assigned by API handler
  type: "email" | "sms";
  to: string;
  message: string;
  shouldFail?: boolean;
}
```

### `FieldError` (validation error unit)

```typescript
interface FieldError {
  field: string;
  message: string;
}
```

### `AcceptedResponse` (202 body)

```typescript
interface AcceptedResponse {
  status: "accepted";
  messageId: string;
}
```

### `ErrorResponse` (400 / 500 body)

```typescript
interface ErrorResponse {
  status: "error";
  errors: FieldError[];
}
```

### `ValidationResult`

```typescript
type ValidationResult =
  | { valid: true }
  | { valid: false; errors: FieldError[] };
```

### Structured Log Entry (examples)

**API inbound request log**:
```json
{
  "level": "INFO",
  "timestamp": "2024-01-15T10:30:00.000Z",
  "path": "/notify",
  "method": "POST",
  "requestId": "abc-123"
}
```

**Worker success log**:
```json
{
  "level": "INFO",
  "timestamp": "2024-01-15T10:30:01.000Z",
  "messageId": "uuid-v4",
  "type": "email",
  "to": "[email protected]",
  "status": "sent"
}
```

**Error log**:
```json
{
  "level": "ERROR",
  "timestamp": "2024-01-15T10:30:02.000Z",
  "messageId": "uuid-v4",
  "error": "Simulated processing failure"
}
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Invalid JSON always produces a 400 response

*For any* string that is not valid JSON, submitting it as the request body to `POST /notify` shall produce an HTTP 400 response with `status: "error"` and a `body` field error.

**Validates: Requirements 1.3**

---

### Property 2: Only "email" and "sms" are valid type values

*For any* string value for the `type` field that is not exactly `"email"` or `"sms"`, the validator shall produce a field error for `"type"`. Conversely, `"email"` and `"sms"` shall never produce a `"type"` field error.

**Validates: Requirements 2.1**

---

### Property 3: Email address validation is enforced for type=email

*For any* `to` value paired with `type: "email"`, the validator shall accept it if and only if it matches the `local-part@domain` email format. Any string not matching that format shall produce a `"to"` field error.

**Validates: Requirements 2.2**

---

### Property 4: E.164 phone number validation is enforced for type=sms

*For any* `to` value paired with `type: "sms"`, the validator shall accept it if and only if it matches the E.164 format (`^\+[1-9]\d{1,14}$`). Any string not matching that format shall produce a `"to"` field error.

**Validates: Requirements 2.3**

---

### Property 5: Message length invariant

*For any* string value for the `message` field, the validator shall reject it (producing a `"message"` field error) if and only if it is empty or exceeds 500 characters. Non-empty strings of length 1–500 shall never produce a `"message"` field error.

**Validates: Requirements 2.4**

---

### Property 6: shouldFail is optional and must be boolean when present

*For any* request where `shouldFail` is absent, no `"shouldFail"` field error shall be produced. *For any* request where `shouldFail` is present and is a boolean (`true` or `false`), no `"shouldFail"` field error shall be produced. *For any* request where `shouldFail` is present and is not a boolean, a `"shouldFail"` field error shall be produced.

**Validates: Requirements 2.5, 2.8**

---

### Property 7: All validation errors are collected and returned together

*For any* input with N invalid fields (N ≥ 2), the validator shall return exactly N field errors — one per invalid field — in a single result. No partial error set shall be returned.

**Validates: Requirements 2.6**

---

### Property 8: Valid requests always produce a 202 response with a messageId

*For any* `NotificationRequest` that passes all validation rules, when the SQS send succeeds, the API handler shall return HTTP 202 with body `{ status: "accepted", messageId: <non-empty string> }`.

**Validates: Requirements 3.3**

---

### Property 9: All accepted messageIds are unique

*For any* collection of N valid notification requests processed by the API handler, all N returned `messageId` values shall be distinct (no two requests share the same `messageId`).

**Validates: Requirements 3.1**

---

### Property 10: SQS payload contains all required fields

*For any* valid `NotificationRequest`, the message published to the Main Queue shall contain `messageId`, `type`, `to`, `message`, and (if provided) `shouldFail` — with values matching the original request.

**Validates: Requirements 3.2**

---

### Property 11: Worker success log contains all required fields

*For any* `QueuedNotification` where `shouldFail` is `false` or absent, the worker shall emit a structured log entry at INFO level containing `messageId`, `type`, `to`, and `status: "sent"`.

**Validates: Requirements 4.2, 4.5**

---

### Property 12: Worker errors propagate without being swallowed

*For any* message that causes the worker to throw an error (e.g., `shouldFail: true`), the error shall propagate out of the Lambda handler function — the handler shall not catch and suppress it.

**Validates: Requirements 4.3, 4.4**

---

### Property 13: API handler logs all inbound requests with required fields

*For any* inbound request to `POST /notify`, the API handler shall emit a structured log entry containing `path`, `method`, and `requestId` fields.

**Validates: Requirements 6.1**

---

### Property 14: Worker logs all consumed messages with required fields

*For any* SQS message consumed by the worker, the worker shall emit a structured log entry containing `messageId`, `type`, and `to` fields.

**Validates: Requirements 6.2**

---

### Property 15: Error logs always include the error message

*For any* error that occurs in the API handler or worker, the structured log entry emitted for that error shall include an `error` field containing the error's message string.

**Validates: Requirements 6.3**

---

### Property 16: Notification message content is never logged

*For any* `QueuedNotification` with arbitrary `message` content, no log entry emitted by the worker shall contain the value of the `message` field.

**Validates: Requirements 6.4**

---

## Error Handling

### API Handler

| Scenario | HTTP Status | Response Body |
|---|---|---|
| Request body is not valid JSON | 400 | `{ status: "error", errors: [{ field: "body", message: "Request body must be valid JSON" }] }` |
| One or more validation fields fail | 400 | `{ status: "error", errors: [{ field: "<field>", message: "<description>" }] }` |
| SQS `SendMessage` throws | 500 | `{ status: "error", errors: [{ field: "queue", message: "Failed to enqueue notification request" }] }` |
| Valid request, SQS succeeds | 202 | `{ status: "accepted", messageId: "<uuid>" }` |

**Design decisions**:
- All validation errors are collected before returning — never short-circuit on the first error.
- SQS errors are caught at the handler boundary and converted to a 500; the original error is logged but not exposed to the client.
- No other error types are caught; unexpected errors propagate as Lambda unhandled exceptions (API Gateway returns 502).

### Worker

| Scenario | Behavior |
|---|---|
| `shouldFail` is `false` or absent | Log success entry, return normally |
| `shouldFail` is `true` | Throw `Error("Simulated processing failure")` — do not catch |
| Message body is malformed JSON | Throw parse error — do not catch |
| Any unexpected error | Do not catch — let SQS retry |

**Design decisions**:
- The worker never catches errors. This is intentional: SQS retry behavior depends on the Lambda function failing. Swallowing errors would cause silent message loss.
- After `maxReceiveCount` (3) failures, SQS automatically moves the message to the DLQ.
- The worker processes messages individually within the batch. If one message fails, only that message is retried (partial batch response pattern is optional for this implementation; default behavior retries the entire batch).

### Structured Logger

- Never throws. If JSON serialization fails, falls back to a plain-text log line.
- Always writes to `stdout` (CloudWatch Lambda integration).
- The `message` field (notification body) is explicitly excluded from all log entries.

---

## Testing Strategy

### Overview

The testing strategy uses a dual approach:
- **Unit / property-based tests** for pure logic (validator, logger, handler response shaping) — run in-process with mocked AWS SDK.
- **Snapshot tests** for CDK infrastructure — verify synthesized CloudFormation template matches expected configuration.
- **Integration tests** (optional, manual) for end-to-end SQS retry and DLQ behavior.

### Property-Based Testing

PBT applies to this feature because the validator and handler contain pure logic functions with large input spaces where input variation reveals edge cases (email formats, phone formats, string lengths, field combinations).

**Library**: [`fast-check`](https://github.com/dubzzz/fast-check) (TypeScript-native, well-maintained, no external dependencies).

**Configuration**: Each property test runs a minimum of **100 iterations**.

**Tag format**: Each property test is tagged with a comment:
```
// Feature: notification-service, Property <N>: <property_text>
```

**Properties to implement as property-based tests** (from Correctness Properties section):

| Property | Test file | What varies |
|---|---|---|
| P1: Invalid JSON → 400 | `api/handler.test.ts` | Arbitrary non-JSON strings |
| P2: type validation | `api/validator.test.ts` | Arbitrary type strings |
| P3: Email format validation | `api/validator.test.ts` | Arbitrary `to` strings with type=email |
| P4: E.164 format validation | `api/validator.test.ts` | Arbitrary `to` strings with type=sms |
| P5: Message length invariant | `api/validator.test.ts` | Strings of length 0, 1–500, 501+ |
| P6: shouldFail optional/boolean | `api/validator.test.ts` | Arbitrary shouldFail values |
| P7: All errors collected | `api/validator.test.ts` | Inputs with multiple invalid fields |
| P8: Valid request → 202 | `api/handler.test.ts` | Valid NotificationRequest objects |
| P9: Unique messageIds | `api/handler.test.ts` | N valid requests |
| P10: SQS payload completeness | `api/handler.test.ts` | Valid NotificationRequest objects |
| P11: Worker success log fields | `worker/handler.test.ts` | Valid QueuedNotification objects |
| P12: Worker errors propagate | `worker/handler.test.ts` | Messages with shouldFail=true |
| P13: API handler request log | `api/handler.test.ts` | Arbitrary requests |
| P14: Worker consumed message log | `worker/handler.test.ts` | Arbitrary QueuedNotification objects |
| P15: Error log includes error field | `shared/logger.test.ts` | Arbitrary Error objects |
| P16: Message content not logged | `worker/handler.test.ts` | QueuedNotification with arbitrary message |

### Unit / Example-Based Tests

- **Specific error shapes**: Verify exact JSON response bodies for known invalid inputs (e.g., missing `type`, invalid email, SQS failure).
- **Edge cases**: Empty string message, exactly 500-char message, 501-char message, `shouldFail` absent vs. `false` vs. `true`.
- **Logger**: Verify `timestamp` and `level` fields are always present; verify `message` field is excluded.

### Infrastructure Snapshot Tests

Using CDK's built-in `assertions` library (`@aws-cdk/assertions` / `aws-cdk-lib/assertions`):

- Verify `MainQueue` has `maxReceiveCount: 3` and references the DLQ.
- Verify `DLQ` has `messageRetentionPeriod` of 14 days (1209600 seconds).
- Verify `WorkerFunction` has an SQS event source mapping to `MainQueue`.
- Verify `ApiHandlerFunction` has `QUEUE_URL` environment variable.
- Verify both Lambda functions use Node.js LTS runtime.
- Verify all 5 resource types are present in the synthesized template.

### Test File Structure

```
/api
  handler.ts
  handler.test.ts       # handler unit + property tests
  validator.ts
  validator.test.ts     # validator unit + property tests
/worker
  handler.ts
  handler.test.ts       # worker unit + property tests
/shared
  logger.ts
  logger.test.ts        # logger unit + property tests
/infra
  stack.ts
  stack.test.ts         # CDK snapshot / assertion tests
```

### Test Runner

**Vitest** (TypeScript-native, fast, compatible with Node.js Lambda code). Run with `vitest --run` for single-pass CI execution.
