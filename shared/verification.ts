/** Public verification uses a record number, never the private application ID. */
export const IRB_NUMBER_PATTERN = /^[A-Za-z0-9-]{6,64}$/;

export function verificationNumber(raw: string): string | null {
  const value = raw.trim();
  return IRB_NUMBER_PATTERN.test(value) ? value.toUpperCase() : null;
}

export function publicCertificatePath(number: string): string {
  if (!IRB_NUMBER_PATTERN.test(number)) throw new Error("Invalid IRB number");
  return `/api/export/public-certificate/${encodeURIComponent(number)}`;
}

/** Require an exact, relative, public route for the record the user selected.
 * Never navigate to an arbitrary URL returned by the API. */
export function checkedCertificatePath(number: string, received: string): string {
  const expected = publicCertificatePath(number);
  if (received !== expected) throw new Error("Invalid certificate download address");
  return expected;
}
