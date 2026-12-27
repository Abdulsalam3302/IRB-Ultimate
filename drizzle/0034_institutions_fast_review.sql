-- Institutions run their own committee on the platform. NULL institutionId means the main committee.
CREATE TABLE IF NOT EXISTS institutions (
  id int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name varchar(200) NOT NULL,
  nameAr varchar(200) NULL,
  kind varchar(24) NOT NULL,
  city varchar(120) NULL,
  country varchar(120) NULL,
  committeeName varchar(200) NULL,
  ncbeReference varchar(200) NULL,
  contactRole varchar(140) NOT NULL,
  contactEmail varchar(320) NOT NULL,
  contactPhone varchar(36) NULL,
  institutionStatus enum('pending','active','suspended','rejected') NOT NULL DEFAULT 'pending',
  requestedByUserId int NOT NULL,
  decidedByUserId int NULL,
  decidedAt timestamp NULL DEFAULT NULL,
  decisionNote varchar(1000) NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS institutions_status_idx ON institutions (institutionStatus, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS institutions_requester_idx ON institutions (requestedByUserId);
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN IF NOT EXISTS institutionId int NULL;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN IF NOT EXISTS aiCategory enum('full_board','expedited','exempt') NULL;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN IF NOT EXISTS aiCategoryReason text NULL;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN IF NOT EXISTS decisionMethod varchar(32) NULL;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN IF NOT EXISTS decisionSignerName varchar(160) NULL;
--> statement-breakpoint
ALTER TABLE applications ADD COLUMN IF NOT EXISTS decisionCommittee varchar(200) NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS applications_institution_idx ON applications (institutionId, status);
--> statement-breakpoint
ALTER TABLE committee_members ADD COLUMN IF NOT EXISTS institutionId int NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS committee_members_institution_idx ON committee_members (institutionId, isActive);
--> statement-breakpoint
-- One row per person, application round and invitation wave.
CREATE TABLE IF NOT EXISTS review_invitations (
  id int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  applicationId int NOT NULL,
  round int NOT NULL,
  userId int NOT NULL,
  attempt int NOT NULL,
  wave int NOT NULL,
  seat varchar(16) NOT NULL,
  sentAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT review_invitations_application FOREIGN KEY (applicationId) REFERENCES applications(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS review_invitation_once ON review_invitations (applicationId, round, userId, attempt);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS review_invitation_user ON review_invitations (userId, sentAt);
