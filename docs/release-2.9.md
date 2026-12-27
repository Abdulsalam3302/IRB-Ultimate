# IRB Saudi Arabia 2.9.0

Fast human decisions, institutions with their own committee, and stricter submissions.

## Decisions
- An administrator, or a senior member of the study's committee, settles a study with one tap. Two ordinary members agreeing also settles it. This applies to every risk level.
- The AI swarm classifies, checks and prepares. It never records a decision. A person always taps.
- The certificate, the public check and the log state how the decision was taken, by whom and for which committee. A full-board study decided directly says that no committee meeting is recorded.
- Nobody can decide a study they submitted or are listed on.
- Administrators keep the full log and can withdraw, reopen, correct details and export the approval register as CSV.

## Institutions
- An institution registers at `/institutions`. A platform administrator activates it. The requester becomes its senior member.
- Applicants choose a committee. Staff reach only their own committee's studies. Suspension closes access at once.
- New appointments need a verified email address.

## Submission and classification
- Three steps: basics, study, submit. Unreliable text is blocked with a fix link.
- Each study is classified as exempt, expedited or full board from its content. Safety rules can raise the level the model suggests, never lower it.

## Invitations
- 10 members and 2 seniors at submission and every 15 minutes, fairly rotated, until decided. No later waves between 23:00 and 06:00 Riyadh time.
- `MAIL_DAILY_LIMIT` and `REVIEW_INVITES_PER_DAY` control volume. Invitations never use the share kept for password resets, codes and certificates.

## Access
- Staff enter a two-factor code once per device and stay signed in until someone signs the device out.
- Several named authenticators per account. Administrators can reset a member's authenticator.
- Separate request limits for anonymous visitors, applicants and staff.

## Database and rollback
Migrations 0034 to 0036 only add tables, columns and indexes. Version 2.8 runs on the same schema, but it knows nothing about institutions. Before rolling back to 2.8:

1. Set `isActive` to 0 on every `committee_members` row with an `institutionId`.
2. Hold open applications with an `institutionId`.
3. Tell staff who enrolled an authenticator after the upgrade to enrol again.

Otherwise institution members would see the main committee's list. A rollback before the first institution is activated needs only the previous image.
