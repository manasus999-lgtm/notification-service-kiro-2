export interface NotificationRequest {
  type: "email" | "sms";
  to: string;
  message: string;
  shouldFail?: boolean;
}

export interface QueuedNotification {
  messageId: string; // UUID v4 assigned by API handler
  type: "email" | "sms";
  to: string;
  message: string;
  shouldFail?: boolean;
}

export interface FieldError {
  field: string;
  message: string;
}

export interface AcceptedResponse {
  status: "accepted";
  messageId: string;
}

export interface ErrorResponse {
  status: "error";
  errors: FieldError[];
}

export type ValidationResult =
  | { valid: true }
  | { valid: false; errors: FieldError[] };
