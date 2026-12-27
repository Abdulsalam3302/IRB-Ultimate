-- Proof that the account holder reads the mailbox. Bound to the address, so a changed email needs a new check.
CREATE TABLE IF NOT EXISTS email_verifications (
  userId int NOT NULL PRIMARY KEY,
  verifiedEmailHash varchar(64) NULL,
  verifiedAt timestamp NULL DEFAULT NULL,
  codeHash varchar(64) NULL,
  codeEmailHash varchar(64) NULL,
  codeExpiresAt timestamp NULL DEFAULT NULL,
  attempts int NOT NULL DEFAULT 0,
  CONSTRAINT email_verifications_user FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
);
