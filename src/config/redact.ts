const SECRET_PATTERN =
  /(postgres(?:ql)?:\/\/\S+|redis:\/\/\S+|secret|password|token|authorization)/i;

export function redactMessage(message: string, fallback: string): string {
  if (SECRET_PATTERN.test(message)) return fallback;
  return message;
}

export function publicErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Startup failed';
  return redactMessage(message, 'Startup failed');
}
