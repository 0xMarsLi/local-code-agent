const PATTERNS: RegExp[] = [
  /(?:password|passwd|secret|token|api[_-]?key|auth|credential)[\s=:'"]+\S+/gi,
  /Bearer\s+[A-Za-z0-9._\-/+=]{20,}/g,
  /[A-Z0-9]{20,}(?=\s|$)/g, // AWS-style keys
];

export function redactSensitive(text: string): string {
  let result = text;
  for (const pattern of PATTERNS) {
    result = result.replace(pattern, "[REDACTED]");
  }
  return result;
}
