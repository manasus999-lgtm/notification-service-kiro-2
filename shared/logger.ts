/**
 * Structured logger that emits single-line JSON to stdout.
 *
 * Rules:
 * - Always includes `level` and `timestamp` (ISO 8601).
 * - Never logs the `message` field (notification body) to avoid sensitive data exposure.
 * - Includes `error` field (error message string) when an Error is provided in fields.
 */
export function log(
  level: "INFO" | "WARN" | "ERROR",
  fields: Record<string, unknown>
): void {
  // Destructure out `message` so it is never written to the log output.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { message: _message, ...safeFields } = fields;

  // If an `error` field is an Error instance, replace it with its message string.
  const errorField =
    safeFields["error"] instanceof Error
      ? safeFields["error"].message
      : safeFields["error"];

  const entry: Record<string, unknown> = {
    level,
    timestamp: new Date().toISOString(),
    ...safeFields,
  };

  // Overwrite error with the string form (or keep as-is if it was already a string).
  if ("error" in safeFields) {
    entry["error"] = errorField;
  }

  try {
    process.stdout.write(JSON.stringify(entry) + "\n");
  } catch {
    // Fallback: if serialization fails, emit a plain-text line so we never throw.
    process.stdout.write(
      `{"level":"${level}","timestamp":"${new Date().toISOString()}","error":"log serialization failed"}\n`
    );
  }
}
