# Requirements Document

## Introduction

The Notification Service is an asynchronous notification dispatch system that exposes an HTTP API for clients to submit notification requests (email or SMS). The API validates incoming requests and enqueues valid ones for background processing by a worker. The worker simulates sending notifications via structured logging. Failed processing is retried up to three times before messages are moved to a Dead Letter Queue (DLQ). All infrastructure is defined using AWS CDK and runs on AWS Lambda, API Gateway, and Amazon SQS.

## Glossary

- **API_Handler**: The AWS Lambda function that handles incoming HTTP requests from API Gateway.
- **Worker**: The AWS Lambda function that consumes messages from the Main Queue and processes notifications.
- **Main_Queue**: The Amazon SQS queue that holds validated notification requests pending processing.
- **DLQ**: The Dead Letter Queue — a separate Amazon SQS queue that receives messages that have exhausted all retry attempts.
- **Notification_Request**: A JSON payload submitted by a client containing `type`, `to`, `message`, and optionally `shouldFail`.
- **Message_ID**: A unique identifier assigned to each accepted notification request.
- **Validator**: The component within the API_Handler responsible for validating Notification_Request fields.
- **Structured_Logger**: The JSON-based logging utility used by both the API_Handler and Worker.

---

## Requirements

### Requirement 1: POST /notify Endpoint

**User Story:** As a client, I want to submit a notification request via HTTP, so that I can trigger email or SMS notifications asynchronously.

#### Acceptance Criteria

1. THE API_Handler SHALL expose a `POST /notify` HTTP endpoint via API Gateway.
2. WHEN a `POST /notify` request is received, THE API_Handler SHALL parse the request body as JSON.
3. IF the request body is not valid JSON, THEN THE API_Handler SHALL return an HTTP 400 response with `{"status": "error", "errors": [{"field": "body", "message": "Request body must be valid JSON"}]}`.

---

### Requirement 2: Input Validation

**User Story:** As a client, I want to receive clear validation errors for malformed requests, so that I can correct my input before resubmitting.

#### Acceptance Criteria

1. THE Validator SHALL validate that the `type` field is present and equals either `"email"` or `"sms"`.
2. WHEN `type` is `"email"`, THE Validator SHALL validate that the `to` field matches a valid email address format (local-part@domain).
3. WHEN `type` is `"sms"`, THE Validator SHALL validate that the `to` field matches a valid E.164 phone number format (e.g., `+15551234567`).
4. THE Validator SHALL validate that the `message` field is present, non-empty, and does not exceed 500 characters.
5. WHERE the `shouldFail` field is provided, THE Validator SHALL validate that its value is a boolean.
6. WHEN one or more validation rules fail, THE Validator SHALL collect all failing field errors and return them together in a single response.
7. WHEN validation fails, THE API_Handler SHALL return an HTTP 400 response with body `{"status": "error", "errors": [{"field": "<field_name>", "message": "<description>"}]}`.
8. THE Validator SHALL treat `shouldFail` as optional; its absence SHALL NOT produce a validation error.

---

### Requirement 3: Enqueue Valid Requests

**User Story:** As a system operator, I want valid notification requests to be queued for async processing, so that the API remains responsive and decoupled from delivery.

#### Acceptance Criteria

1. WHEN a Notification_Request passes all validation rules, THE API_Handler SHALL assign a unique Message_ID to the request.
2. WHEN a Notification_Request passes all validation rules, THE API_Handler SHALL publish the Notification_Request along with its Message_ID to the Main_Queue.
3. WHEN the message is successfully enqueued, THE API_Handler SHALL return an HTTP 202 response with body `{"status": "accepted", "messageId": "<Message_ID>"}`.
4. IF the Main_Queue is unavailable, THEN THE API_Handler SHALL return an HTTP 500 response with `{"status": "error", "errors": [{"field": "queue", "message": "Failed to enqueue notification request"}]}`.

---

### Requirement 4: Worker Message Processing

**User Story:** As a system operator, I want a worker to process queued notifications, so that notifications are dispatched asynchronously without blocking the API.

#### Acceptance Criteria

1. WHEN a message is available on the Main_Queue, THE Worker SHALL consume and process it.
2. WHEN processing a message where `shouldFail` is `false` or absent, THE Worker SHALL log the notification details using the Structured_Logger at INFO level.
3. WHEN processing a message where `shouldFail` is `true`, THE Worker SHALL throw an error to simulate a processing failure.
4. THE Worker SHALL NOT swallow errors; all unhandled errors SHALL propagate to allow SQS retry behavior to trigger.
5. WHEN a message is successfully processed, THE Worker SHALL log a structured JSON entry containing `messageId`, `type`, `to`, and a `status` of `"sent"`.

---

### Requirement 5: Retry and Dead Letter Queue

**User Story:** As a system operator, I want failed messages to be retried and eventually moved to a DLQ, so that transient failures are handled gracefully and no messages are silently lost.

#### Acceptance Criteria

1. THE Main_Queue SHALL be configured with a maximum receive count of 3, so that each message is attempted up to 3 times before being moved.
2. WHEN a message has been received and failed 3 times, THE Main_Queue SHALL move the message to the DLQ automatically.
3. THE DLQ SHALL be a separate Amazon SQS queue from the Main_Queue.
4. THE DLQ SHALL retain failed messages for a minimum of 14 days to allow for inspection and replay.

---

### Requirement 6: Structured Logging

**User Story:** As a system operator, I want all Lambda functions to emit structured JSON logs, so that I can query and monitor system behavior in CloudWatch.

#### Acceptance Criteria

1. THE API_Handler SHALL emit a structured JSON log entry for every inbound request, including `path`, `method`, and `requestId`.
2. THE Worker SHALL emit a structured JSON log entry for every message consumed, including `messageId`, `type`, and `to`.
3. WHEN an error occurs in the API_Handler or Worker, THE Structured_Logger SHALL include an `error` field with the error message in the log entry.
4. THE Structured_Logger SHALL NOT log the full content of the `message` field at DEBUG level or below to avoid sensitive data exposure.

---

### Requirement 7: Infrastructure as Code

**User Story:** As a developer, I want all AWS infrastructure defined in CDK, so that the environment is reproducible and version-controlled.

#### Acceptance Criteria

1. THE infrastructure code SHALL define the API Gateway, API_Handler Lambda, Worker Lambda, Main_Queue, and DLQ as CDK constructs.
2. THE Main_Queue CDK construct SHALL reference the DLQ and configure `maxReceiveCount` to 3.
3. THE Worker Lambda CDK construct SHALL be configured with the Main_Queue as an event source.
4. THE API_Handler Lambda CDK construct SHALL receive the Main_Queue URL as an environment variable.
5. THE infrastructure code SHALL use the latest Node.js LTS runtime for both Lambda functions.
6. THE infrastructure code SHALL be located in the `/infra` directory, API handler code in `/api`, and Worker code in `/worker`.
