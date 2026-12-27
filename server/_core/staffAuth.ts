import { TRPCError } from "@trpc/server";
import { ENV } from "./env";
import { isPlatformOwner, type OwnerIdentity } from "./ownerAuthority";

/** `factorEnrolled` is read from the database with the session, for the owner only. */
type StaffIdentity = OwnerIdentity & { factorEnrolled?: boolean };

/** The appointed owner is exempt until an authenticator is set up on the owner
 * account. Every other staff identity retains the configured MFA policy. This is
 * also the authoritative policy for auth.me.
 */
export function staffMfaRequired(user: StaffIdentity | null | undefined): boolean {
  return ENV.isProduction && process.env.STAFF_MFA_REQUIRED !== "false"
    && (!isPlatformOwner(user) || user?.factorEnrolled === true);
}

/** Assurance comes from a verified provider JWT or the native staff factor exchange. */
export function assertStaffMfa(user: StaffIdentity & { authLevel?: string }): void {
  if (staffMfaRequired(user) && user.authLevel !== "aal2") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Complete multi-factor verification to continue to staff tools." });
  }
}
