CREATE TABLE IF NOT EXISTS chair_authority (
  userId int NOT NULL,
  revision int NOT NULL,
  seatId int NOT NULL,
  issuingInstitution varchar(200) NOT NULL,
  committeeName varchar(200) NOT NULL,
  ncbeRegistrationReference varchar(200) NOT NULL,
  signatoryAuthorizationReference varchar(200) NOT NULL,
  qualificationReference varchar(500) NOT NULL,
  validFrom date NOT NULL,
  validUntil date NULL,
  recordedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (userId, revision)
);
