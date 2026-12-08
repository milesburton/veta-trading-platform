export function createExecIdGenerator(
  prefix: string,
  runId = `${Date.now().toString(36)}${crypto.randomUUID().slice(0, 4)}`.toUpperCase()
): () => string {
  let seq = 1;
  return () => `${prefix}-${runId}-${String(seq++).padStart(8, "0")}`;
}
