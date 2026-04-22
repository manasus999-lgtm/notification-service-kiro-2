import { QueuedNotification } from "../shared/types.js";
import { log } from "../shared/logger.js";

// Minimal inline SQS event types — no @types/aws-lambda needed
interface SQSRecord {
  messageId: string;
  body: string;
}

interface SQSEvent {
  Records: SQSRecord[];
}

export async function handler(event: SQSEvent): Promise<void> {
  for (const record of event.Records) {
    // Step 1: Parse message body as QueuedNotification (throws on malformed JSON — intentional)
    const notification: QueuedNotification = JSON.parse(record.body);

    const { messageId, type, to } = notification;

    // Step 2: Log structured entry with messageId, type, to
    log("INFO", { messageId, type, to });

    // Step 3: If shouldFail === true, throw — do NOT catch
    if (notification.shouldFail === true) {
      throw new Error("Simulated processing failure");
    }

    // Step 4: Log success entry
    log("INFO", { messageId, type, to, status: "sent" });
  }
}
