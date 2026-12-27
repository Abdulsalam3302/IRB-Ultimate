// Private operating targets. They do not change eligibility or authorize decisions.
export const handlingTargetMinutes = 60;
export const reminderMinutes = 45;
/** What applicants are promised. */
export const promisedHours = 24;

// Review invitations. Wave 0 goes out at submission, then one wave per period
// while the application is undecided.
export const waveMinutes = 15;
export const waveMembers = 10;
export const waveSeniors = 2;
/** Emails to one person for one application round, and the time between them. */
export const maxInvitationEmails = 3;
export const invitationGapMinutes = 45;
/** Invitations counted when choosing whose turn it is. */
export const rotationDays = 7;

// Riyadh has no daylight saving time.
export const quietFromHour = 23;
export const quietToHour = 6;
const riyadhOffset = 3 * 3600_000;

/** The end of the current quiet night in Riyadh, or null during the day. */
export function quietUntil(now: Date): Date | null {
  const local = new Date(now.getTime() + riyadhOffset);
  const hour = local.getUTCHours();
  if (hour >= quietToHour && hour < quietFromHour) return null;
  local.setUTCHours(quietToHour + (hour >= quietFromHour ? 24 : 0), 0, 0, 0);
  return new Date(local.getTime() - riyadhOffset);
}
