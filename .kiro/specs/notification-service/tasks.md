# Implementation Plan: Notification Service

## Overview

Implement an asynchronous notification dispatch system using TypeScript on AWS Lambda. The API handler validates and enqueues requests; the worker consumes and processes them; all infrastructure is defined in CDK. Tasks are ordered to build shared foundations first, then the API layer, then the worker, then infrastructure wiring.

## Tasks

- [x] 1. Set up project structure, shared types, and logger
  - Create the `/api`, `/worker`, `/shared`, and `/infra` directories
  - Create `shared/types.ts` defining `NotificationRequest`, `QueuedNotification`, `FieldError`, `ValidationResult`, `AcceptedResponse`, and `ErrorResponse` interfaces
  - Create `shared/logger.ts` implementing the `log(level, fields)` function: serializes to single-line JSON on stdout, always includes `level` and `timestamp` (ISO 8601), never includes the `message` field (notification body), includes `error` field when provided
  - Set up `package.json` with TypeScript, Vitest, fast-check, aws-cdk-lib, and AWS SDK v3 (`@aws-sdk/client-sqs`) dependencies
  - Set up `tsconfig.json` for Node.js LTS target
  - Set up `vitest.config.ts`
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 7.6_

  - [x] 1.1 Write property tests for the structured logger
    - **Property 15: Error logs always include the error message** — for any `Error` object passed to `log`, the emitted JSON entry shall contain an `error` field with the error's message string
    - **Validates: Requirements 6.3**
    - **Property 16: Notification message content is never logged** — for any arbitrary string passed as a `message` field value, no log entry emitted by the logger shall contain that value
    - **Validates: Requirements 6.4**
    - Test file: `shared/logger.test.ts`

  - [x] 1.2 Write unit tests for the structured logger
    - Verify `level` and `timestamp` fields are always present in every log entry
    - Verify `timestamp` is a valid ISO 8601 string
    - Verify the `message` field (notification body) is excluded from log output
    - Test file: `shared/logger.test.ts`

- [x] 2. Implement the request validator
  - Create `api/validator.ts` exporting `validate(input: unknown): ValidationResult`
  - Implement all validation rules collecting all errors before returning (no short-circuit):
    - `type`: required, must be `"email"` or `"sms"`
    - `to`: required; email regex for `type === "email"`; E.164 regex (`^\+[1-9]\d{1,14}$`) for `type === "sms"`
    - `message`: required, non-empty, max 500 characters
    - `shouldFail`: optional; if present must be a boolean
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_

  - [x] 2.1 Write property test for type field validation
    - **Property 2: Only "email" and "sms" are valid type values** — for any string that is not `"email"` or `"sms"`, `validate` shall produce a `"type"` field error; `"email"` and `"sms"` shall never produce a `"type"` field error
    - **Validates: Requirements 2.1**
    - Test file: `api/validator.test.ts`

  - [x] 2.2 Write property test for email address validation
    - **Property 3: Email address validation is enforced for type=email** — for any `to` value with `type: "email"`, the validator shall accept it if and only if it matches `local-part@domain` format
    - **Validates: Requirements 2.2**
    - Test file: `api/validator.test.ts`

  - [x] 2.3 Write property test for E.164 phone number validation
    - **Property 4: E.164 phone number validation is enforced for type=sms** — for any `to` value with `type: "sms"`, the validator shall accept it if and only if it matches `^\+[1-9]\d{1,14}$`
    - **Validates: Requirements 2.3**
    - Test file: `api/validator.test.ts`

  - [x] 2.4 Write property test for message length invariant
    - **Property 5: Message length invariant** — the validator shall reject `message` if and only if it is empty or exceeds 500 characters; strings of length 1–500 shall never produce a `"message"` field error
    - **Validates: Requirements 2.4**
    - Test file: `api/validator.test.ts`

  - [x] 2.5 Write property test for shouldFail optional/boolean rule
    - **Property 6: shouldFail is optional and must be boolean when present** — absent `shouldFail` produces no error; boolean `shouldFail` produces no error; non-boolean `shouldFail` produces a `"shouldFail"` field error
    - **Validates: Requirements 2.5, 2.8**
    - Test file: `api/validator.test.ts`

  - [x] 2.6 Write property test for all-errors-collected behavior
    - **Property 7: All validation errors are collected and returned together** — for any input with N invalid fields (N ≥ 2), `validate` shall return exactly N field errors in a single result
    - **Validates: Requirements 2.6**
    - Test file: `api/validator.test.ts`

  - [x] 2.7 Write unit tests for the validator
    - Test exact error shapes for known invalid inputs: missing `type`, invalid email, invalid E.164, empty `message`, 501-char `message`, non-boolean `shouldFail`
    - Test edge cases: exactly 500-char `message`, `shouldFail` absent vs. `false` vs. `true`
    - Test that a fully valid email request and a fully valid SMS request each return `{ valid: true }`
    - Test file: `api/validator.test.ts`

- [x] 3. Implement the API handler
  - Create `api/handler.ts` exporting a Lambda handler compatible with API Gateway Proxy integration
  - Implement the internal flow:
    1. Log inbound request with `path`, `method`, `requestId` using the shared logger
    2. Parse `event.body` as JSON; return 400 with body-field error on parse failure
    3. Pass parsed object to `validate`; return 400 with collected errors on failure
    4. Generate a UUID v4 `messageId` (use `crypto.randomUUID()`)
    5. Send `QueuedNotification` to SQS Main Queue via `@aws-sdk/client-sqs` `SendMessageCommand` using `QUEUE_URL` env var
    6. Return 202 `{ status: "accepted", messageId }` on success
    7. Catch SQS errors, log them, and return 500 with queue-field error
  - _Requirements: 1.1, 1.2, 1.3, 3.1, 3.2, 3.3, 3.4, 6.1_

  - [x] 3.1 Write property test for invalid JSON → 400
    - **Property 1: Invalid JSON always produces a 400 response** — for any string that is not valid JSON, the handler shall return HTTP 400 with `status: "error"` and a `"body"` field error
    - **Validates: Requirements 1.3**
    - Test file: `api/handler.test.ts` (mock `SQSClient`)

  - [x] 3.2 Write property test for valid request → 202
    - **Property 8: Valid requests always produce a 202 response with a messageId** — for any `NotificationRequest` passing all validation rules, when SQS send succeeds, the handler shall return HTTP 202 with `{ status: "accepted", messageId: <non-empty string> }`
    - **Validates: Requirements 3.3**
    - Test file: `api/handler.test.ts`

  - [x] 3.3 Write property test for unique messageIds
    - **Property 9: All accepted messageIds are unique** — for any N valid notification requests processed by the handler, all N returned `messageId` values shall be distinct
    - **Validates: Requirements 3.1**
    - Test file: `api/handler.test.ts`

  - [x] 3.4 Write property test for SQS payload completeness
    - **Property 10: SQS payload contains all required fields** — for any valid `NotificationRequest`, the message published to the Main Queue shall contain `messageId`, `type`, `to`, `message`, and (if provided) `shouldFail` with values matching the original request
    - **Validates: Requirements 3.2**
    - Test file: `api/handler.test.ts`

  - [x] 3.5 Write property test for API handler request logging
    - **Property 13: API handler logs all inbound requests with required fields** — for any inbound request, the handler shall emit a structured log entry containing `path`, `method`, and `requestId` fields
    - **Validates: Requirements 6.1**
    - Test file: `api/handler.test.ts`

  - [x] 3.6 Write unit tests for the API handler
    - Test 400 response shape for invalid JSON body
    - Test 400 response shape for validation failures (exact error array)
    - Test 202 response shape for a valid email request and a valid SMS request
    - Test 500 response shape when `SQSClient.send` throws
    - Test file: `api/handler.test.ts`

- [x] 4. Checkpoint — ensure all tests pass
  - Run `vitest --run` and confirm all tests in `shared/` and `api/` pass. Ask the user if any questions arise before continuing.

- [x] 5. Implement the worker handler
  - Create `worker/handler.ts` exporting a Lambda handler compatible with SQS event source mapping
  - Implement per-message processing within the batch:
    1. Parse message body as `QueuedNotification`
    2. Log structured entry with `messageId`, `type`, `to` using the shared logger
    3. If `shouldFail === true`, throw `new Error("Simulated processing failure")` — do not catch it
    4. Otherwise, log `{ messageId, type, to, status: "sent" }` at INFO level
  - Do not wrap the handler body in a try/catch — errors must propagate to trigger SQS retries
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_

  - [x] 5.1 Write property test for worker success log fields
    - **Property 11: Worker success log contains all required fields** — for any `QueuedNotification` where `shouldFail` is `false` or absent, the worker shall emit a structured log entry at INFO level containing `messageId`, `type`, `to`, and `status: "sent"`
    - **Validates: Requirements 4.2, 4.5**
    - Test file: `worker/handler.test.ts`

  - [x] 5.2 Write property test for worker error propagation
    - **Property 12: Worker errors propagate without being swallowed** — for any message with `shouldFail: true`, the error shall propagate out of the Lambda handler; the handler shall not catch and suppress it
    - **Validates: Requirements 4.3, 4.4**
    - Test file: `worker/handler.test.ts`

  - [x] 5.3 Write property test for worker consumed message logging
    - **Property 14: Worker logs all consumed messages with required fields** — for any SQS message consumed by the worker, the worker shall emit a structured log entry containing `messageId`, `type`, and `to` fields
    - **Validates: Requirements 6.2**
    - Test file: `worker/handler.test.ts`

  - [x] 5.4 Write property test for message content not logged
    - **Property 16: Notification message content is never logged** — for any `QueuedNotification` with arbitrary `message` content, no log entry emitted by the worker shall contain the value of the `message` field
    - **Validates: Requirements 6.4**
    - Test file: `worker/handler.test.ts`

  - [x] 5.5 Write unit tests for the worker handler
    - Test that a message with `shouldFail: false` logs `status: "sent"` and does not throw
    - Test that a message with `shouldFail` absent logs `status: "sent"` and does not throw
    - Test that a message with `shouldFail: true` throws and does not log `status: "sent"`
    - Test that a malformed message body (invalid JSON) causes the handler to throw
    - Test file: `worker/handler.test.ts`

- [x] 6. Checkpoint — ensure all tests pass
  - Run `vitest --run` and confirm all tests in `worker/` pass. Ask the user if any questions arise before continuing.

- [x] 7. Implement CDK infrastructure stack
  - Create `infra/stack.ts` defining a single CDK stack with all required constructs:
    - `DeadLetterQueue`: SQS queue with `messageRetentionPeriod` of 14 days (1,209,600 seconds)
    - `MainQueue`: SQS queue with `deadLetterQueue: { queue: dlq, maxReceiveCount: 3 }`
    - `ApiHandlerFunction`: Node.js LTS Lambda, `QUEUE_URL` env var set to `MainQueue.queueUrl`, granted `sqs:SendMessage` on `MainQueue`
    - `WorkerFunction`: Node.js LTS Lambda, `SqsEventSource` from `MainQueue`
    - `RestApi`: API Gateway `RestApi` with `POST /notify` integrated to `ApiHandlerFunction`
  - Create `infra/app.ts` as the CDK entry point
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_

  - [x] 7.1 Write CDK snapshot and assertion tests for the infrastructure stack
    - Verify `MainQueue` has `maxReceiveCount: 3` and references the DLQ
    - Verify `DLQ` has `messageRetentionPeriod` of 1,209,600 seconds (14 days)
    - Verify `WorkerFunction` has an SQS event source mapping to `MainQueue`
    - Verify `ApiHandlerFunction` has `QUEUE_URL` environment variable
    - Verify both Lambda functions use the Node.js LTS runtime
    - Verify all 5 resource types (API Gateway, API Lambda, Worker Lambda, Main Queue, DLQ) are present in the synthesized template
    - Test file: `infra/stack.test.ts` using `aws-cdk-lib/assertions`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

- [x] 8. Final checkpoint — ensure all tests pass
  - Run `vitest --run` and confirm all tests across `shared/`, `api/`, `worker/`, and `infra/` pass. Ask the user if any questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests use `fast-check` with a minimum of 100 iterations per property
- Each property test is tagged with a comment: `// Feature: notification-service, Property <N>: <property_text>`
- Unit tests and property tests are complementary — both are included where applicable
- The worker must never catch errors; SQS retry behavior depends on Lambda failures propagating
- The `message` field (notification body) must never appear in any log output
- Run tests with `vitest --run` for single-pass execution
