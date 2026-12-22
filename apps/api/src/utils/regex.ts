/** Escapes a string for safe use inside a RegExp (shared by API route modules). */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
