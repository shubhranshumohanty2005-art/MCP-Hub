/**
 * Guards object keys that come from remote (WebSocket) event payloads before
 * they are used as computed keys in state updates. Prevents prototype
 * pollution / remote property injection (CodeQL js/remote-property-injection).
 */
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isSafeEventKey(key: unknown): key is string {
  return typeof key === "string" && key.length > 0 && !UNSAFE_KEYS.has(key);
}
