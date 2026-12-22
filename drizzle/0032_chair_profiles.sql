CREATE TABLE IF NOT EXISTS chair_profiles (
  userId int NOT NULL,
  profileId int NOT NULL,
  revision int NOT NULL,
  removedAt timestamp NULL DEFAULT NULL,
  PRIMARY KEY (userId, profileId),
  UNIQUE KEY chair_profile_revision (userId, revision)
);
