import {
  int,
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
