CREATE TABLE IF NOT EXISTS committee_work (
  applicationId int NOT NULL PRIMARY KEY,
  round int NOT NULL,
  token varchar(36) NOT NULL,
  userId int NOT NULL,
  workState enum('claimed','held','archived') NOT NULL,
  reason text,
  expiresAt timestamp NULL DEFAULT NULL,
  CONSTRAINT committee_work_application FOREIGN KEY (applicationId) REFERENCES applications(id) ON DELETE CASCADE
);
