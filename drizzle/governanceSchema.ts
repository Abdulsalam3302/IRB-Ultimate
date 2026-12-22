import {
  int,
  date,
  primaryKey,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  varchar,
  uniqueIndex,
} from "drizzle-orm/mysql-core";

export const directory = mysqlTable("account_directory", {
  userId: int("userId").primaryKey(),
  memberNumber: int("memberNumber").notNull().unique(),
  phone: varchar("phone", { length: 16 }),
});

export const directorySequence = mysqlTable("directory_sequence", {
  id: int("id").primaryKey(),
  nextNumber: int("nextNumber").notNull(),
});

export const appeals = mysqlTable(
  "application_appeals",
  {
    id: int("id").primaryKey().autoincrement(),
    applicationId: int("applicationId").notNull(),
    submissionCount: int("submissionCount").notNull(),
    applicantId: int("applicantId").notNull(),
    grounds: text("grounds").notNull(),
    decisionAt: timestamp("decisionAt").notNull(),
    originalSignerId: int("originalSignerId").notNull(),
    originalReason: text("originalReason").notNull(),
    outcome: mysqlEnum("outcome", ["pending", "upheld", "reopened"])
      .default("pending")
      .notNull(),
    resolution: text("resolution"),
    resolvedBy: int("resolvedBy"),
    resolvedAt: timestamp("resolvedAt"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
  },
  table => [
    uniqueIndex("appeal_round").on(table.applicationId, table.submissionCount),
  ]
);

// Each revision is a private, dated attestation by the designated account.
// Keep the version referenced by a signed decision when authority is renewed.
export const chairAuthority = mysqlTable(
  "chair_authority",
  {
    userId: int("userId").notNull(),
    revision: int("revision").notNull(),
    seatId: int("seatId").notNull(),
    issuingInstitution: varchar("issuingInstitution", {
      length: 200,
    }).notNull(),
    committeeName: varchar("committeeName", { length: 200 }).notNull(),
    ncbeRegistrationReference: varchar("ncbeRegistrationReference", {
      length: 200,
    }).notNull(),
    signatoryAuthorizationReference: varchar(
      "signatoryAuthorizationReference",
      { length: 200 }
    ).notNull(),
    qualificationReference: varchar("qualificationReference", {
      length: 500,
    }).notNull(),
    validFrom: date("validFrom", { mode: "string" }).notNull(),
    validUntil: date("validUntil", { mode: "string" }),
    recordedAt: timestamp("recordedAt").defaultNow().notNull(),
  },
  t => [primaryKey({ columns: [t.userId, t.revision] })]
);

// A profile points to its latest immutable attestation. Only the most recent
// attestation across all profiles can be used for a new decision.
export const chairProfiles = mysqlTable(
  "chair_profiles",
  {
    userId: int("userId").notNull(),
    profileId: int("profileId").notNull(),
    revision: int("revision").notNull(),
    removedAt: timestamp("removedAt"),
  },
  t => [
    primaryKey({ columns: [t.userId, t.profileId] }),
    uniqueIndex("chair_profile_revision").on(t.userId, t.revision),
  ]
);
