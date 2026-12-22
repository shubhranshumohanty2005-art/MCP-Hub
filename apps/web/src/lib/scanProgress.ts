/**
 * Immutable upsert for Map-based state. Remote (WebSocket) ids are stored as
 * plain Map keys, so attacker-controlled keys can never become object property
 * writes (CodeQL js/remote-property-injection).
 */
export function upsertScanProgress<K, V>(prev: Map<K, V>, key: K, value: V): Map<K, V> {
  const next = new Map(prev);
  next.set(key, value);
  return next;
}
