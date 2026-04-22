Build a Notification Service that allows clients to send notifications via an API.

## Requirements

### API
- Create a POST /notify endpoint
- Accept JSON input:
  {
    "type": "email | sms",
    "to": "string",
    "message": "string",
    "shouldFail": "boolean (optional)"
  }

### Validation
- "type" must be either "email" or "sms"
- "to" must be:
  - valid email if type = email
  - valid phone number if type = sms
- "message" must be non-empty and max length 500
- "shouldFail" is optional and must be boolean if provided
- Return all validation errors in a structured format

### Behavior
- API should NOT send notifications directly
- It should push valid requests to a queue for async processing

### Processing
- A worker should consume messages from the queue
- If "shouldFail" is true, the worker should simulate a failure by throwing an error
- Otherwise, simulate sending notification by logging the message

### Retry & Dead Letter Queue (DLQ)
- Configure queue to retry failed messages up to 3 times
- After max retries, message should be moved to a Dead Letter Queue (DLQ)
- DLQ should be a separate queue

### Responses
- Success:
  {
    "status": "accepted",
    "messageId": "string"
  }

- Error:
  {
    "status": "error",
    "errors": [
      { "field": "string", "message": "string" }
    ]
  }

### Infrastructure
- Use AWS services:
  - API Gateway for endpoint
  - Lambda for API and worker
  - SQS for main queue and DLQ
- Infrastructure should be defined using CDK

### Constraints
- Keep implementation simple but production-like
- Follow clean structure (separate API, worker, infra)
- Ensure deterministic behavior and consistent responses