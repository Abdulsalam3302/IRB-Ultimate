-- Several named authenticators per staff account, one sign-in attempt per challenge,
-- and staff sessions that last until somebody ends them.
CREATE TABLE IF NOT EXISTS staff_authenticators (
  id int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  userId int NOT NULL,
  name varchar(80) NOT NULL,
  encryptedSecret varchar(256) NOT NULL,
  lastCounter int NULL,
  mailboxTrusted boolean NOT NULL DEFAULT true,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lastUsedAt timestamp NULL DEFAULT NULL,
  CONSTRAINT staff_authenticators_account FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS staff_authenticators_name ON staff_authenticators (userId, name);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_totp_challenges (
  challengeHash varchar(64) NOT NULL PRIMARY KEY,
  userId int NOT NULL,
  encryptedSecret varchar(256) NULL,
  name varchar(80) NULL,
  approvedByAuthenticatorId int NULL,
  expiresAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT staff_totp_challenges_account FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_totp_challenges_user ON staff_totp_challenges (userId, expiresAt);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_sessions (
  tokenHash varchar(64) NOT NULL PRIMARY KEY,
  userId int NOT NULL,
  authenticatorId int NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lastSeenAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT staff_sessions_account FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_sessions_user ON staff_sessions (userId, authenticatorId);
--> statement-breakpoint
ALTER TABLE account_auth_state ADD COLUMN IF NOT EXISTS mailboxProvenAt timestamp NULL DEFAULT NULL;
--> statement-breakpoint
-- Existing authenticators keep working. The old table stays untouched for a rollback.
INSERT INTO staff_authenticators (userId, name, encryptedSecret, lastCounter, mailboxTrusted, createdAt)
SELECT n.userId, 'Authenticator 1', n.encryptedSecret, n.lastCounter, true, n.verifiedAt
FROM native_staff_totp n
WHERE n.verifiedAt IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM staff_authenticators a WHERE a.userId = n.userId);
