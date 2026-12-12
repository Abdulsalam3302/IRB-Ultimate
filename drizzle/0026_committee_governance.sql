ALTER TABLE committee_members ADD COLUMN IF NOT EXISTS isSenior boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS actorRole enum('user','committee','senior','admin') NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_audit_role_id ON audit_log (actorRole, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (createdAt);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_analytics_event_created ON analytics_events (eventType, createdAt);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_app_created ON applications (createdAt);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS account_directory (
 userId int PRIMARY KEY,
 memberNumber int NOT NULL UNIQUE,
 phone varchar(16),
 INDEX idx_directory_phone (phone)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS directory_sequence (id int PRIMARY KEY, nextNumber int NOT NULL);
--> statement-breakpoint
INSERT IGNORE INTO directory_sequence (id, nextNumber) VALUES (1, 2);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS application_appeals (
 id int AUTO_INCREMENT PRIMARY KEY,
 applicationId int NOT NULL,
 submissionCount int NOT NULL,
 applicantId int NOT NULL,
 grounds text NOT NULL,
 decisionAt timestamp NOT NULL,
 originalSignerId int NOT NULL,
 originalReason text NOT NULL,
 outcome enum('pending','upheld','reopened') NOT NULL DEFAULT 'pending',
 resolution text,
 resolvedBy int,
 resolvedAt timestamp NULL,
 createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY appeal_round (applicationId,submissionCount),
 INDEX appeal_work (outcome,id)
);
