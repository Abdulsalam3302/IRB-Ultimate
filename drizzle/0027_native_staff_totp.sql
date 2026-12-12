CREATE TABLE IF NOT EXISTS native_staff_totp (
  userId int NOT NULL PRIMARY KEY,
  encryptedSecret varchar(256) NOT NULL,
  verifiedAt timestamp NULL,
  lastCounter int NULL,
  challengeHash varchar(64) NULL,
  challengeUntil timestamp NULL,
  CONSTRAINT native_staff_totp_account FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
);
