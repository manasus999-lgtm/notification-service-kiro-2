import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import type {
  QueuedNotification,
  ErrorResponse,
  AcceptedResponse,
} from "../shared/types.js";
import { log } from "../shared/logger.js";
import { validate } from "./validator.js";

// Minimal API Gateway Proxy types (avoids requiring @types/aws-lambda)
interface APIGatewayProxyEvent {
  path: string;
  httpMethod: string;
  body: string | null;
  requestContext: {
    requestId: string;
  };
}

interface APIGatewayProxyResult {
  statusCode: number;
  body: string;
}

const sqsClient = new SQSClient({});

export async function handler(
  event: APIGatewayProxyEvent
): Promise<APIGatewayProxyResult> {
  // Step 1: Log inbound request with path, method, requestId
  log("INFO", {
    path: event.path,
    method: event.httpMethod,
    requestId: event.requestContext?.requestId,
  });

  // Step 2: Parse request body as JSON; return 400 on parse failure
  let parsed: unknown;
  try {
    parsed = JSON.parse(event.body ?? "");
  } catch {
    const body: ErrorResponse = {
      status: "error",
      errors: [{ field: "body", message: "Request body must be valid JSON" }],
    };
    return {
      statusCode: 400,
      body: JSON.stringify(body),
    };
  }

  // Step 3: Validate parsed object; return 400 with collected errors on failure
  const result = validate(parsed);
  if (!result.valid) {
    const body: ErrorResponse = {
      status: "error",
      errors: result.errors,
    };
    return {
      statusCode: 400,
      body: JSON.stringify(body),
    };
  }

  // Step 4: Generate UUID v4 messageId
  const messageId = crypto.randomUUID();

  // Step 5: Build QueuedNotification and send to SQS Main Queue
  const input = parsed as {
    type: "email" | "sms";
    to: string;
    message: string;
    shouldFail?: boolean;
  };

  const queuedNotification: QueuedNotification = {
    messageId,
    type: input.type,
    to: input.to,
    message: input.message,
    ...(input.shouldFail !== undefined && { shouldFail: input.shouldFail }),
  };

  try {
    await sqsClient.send(
      new SendMessageCommand({
        QueueUrl: process.env["QUEUE_URL"],
        MessageBody: JSON.stringify(queuedNotification),
      })
    );
  } catch (err) {
    // Step 7: Catch SQS errors, log them, return 500
    log("ERROR", {
      error: err instanceof Error ? err : new Error(String(err)),
      messageId,
    });
    const body: ErrorResponse = {
      status: "error",
      errors: [
        { field: "queue", message: "Failed to enqueue notification request" },
      ],
    };
    return {
      statusCode: 500,
      body: JSON.stringify(body),
    };
  }

  // Step 6: Return 202 Accepted with messageId
  const body: AcceptedResponse = {
    status: "accepted",
    messageId,
  };
  return {
    statusCode: 202,
    body: JSON.stringify(body),
  };
}
