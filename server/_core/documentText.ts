/** Keep writing direction in the template, outside supplied strings. XML
 * 1.0 also rejects unpaired surrogates and most C0 control characters.
 */
export function documentText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069\ud800-\udfff\ufffe\uffff]/gu, "");
}
