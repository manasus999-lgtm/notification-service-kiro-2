import type { FieldError, ValidationResult } from "../shared/types.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_REGEX = /^\+[1-9]\d{1,14}$/;
const MAX_MESSAGE_LENGTH = 500;

function validateType(input: Record<string, unknown>, errors: FieldError[]): void {
  const { type } = input;
  if (type === undefined || type === null) {
    errors.push({ field: "type", message: "type is required" });
  } else if (type !== "email" && type !== "sms") {
    errors.push({ field: "type", message: 'type must be "email" or "sms"' });
  }
}

function validateTo(input: Record<string, unknown>, errors: FieldError[]): void {
  const { type, to } = input;
  if (to === undefined || to === null) {
    errors.push({ field: "to", message: "to is required" });
    return;
  }
  if (typeof to !== "string") {
    errors.push({ field: "to", message: "to must be a string" });
    return;
  }
  if (type === "email" && !EMAIL_REGEX.test(to)) {
    errors.push({ field: "to", message: "to must be a valid email address" });
  } else if (type === "sms" && !E164_REGEX.test(to)) {
    errors.push({ field: "to", message: "to must be a valid E.164 phone number" });
  }
}

function validateMessage(input: Record<string, unknown>, errors: FieldError[]): void {
  const { message } = input;
  if (message === undefined || message === null) {
    errors.push({ field: "message", message: "message is required" });
    return;
  }
  if (typeof message !== "string") {
    errors.push({ field: "message", message: "message must be a string" });
    return;
  }
  if (message.length === 0) {
    errors.push({ field: "message", message: "message must not be empty" });
  } else if (message.length > MAX_MESSAGE_LENGTH) {
    errors.push({ field: "message", message: `message must not exceed ${MAX_MESSAGE_LENGTH} characters` });
  }
}

function validateShouldFail(input: Record<string, unknown>, errors: FieldError[]): void {
  const { shouldFail } = input;
  if (shouldFail === undefined) {
    return;
  }
  if (typeof shouldFail !== "boolean") {
    errors.push({ field: "shouldFail", message: "shouldFail must be a boolean" });
  }
}

export function validate(input: unknown): ValidationResult {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return {
      valid: false,
      errors: [{ field: "body", message: "Request body must be a JSON object" }],
    };
  }

  const record = input as Record<string, unknown>;
  const errors: FieldError[] = [];

  validateType(record, errors);
  validateTo(record, errors);
  validateMessage(record, errors);
  validateShouldFail(record, errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true };
}
