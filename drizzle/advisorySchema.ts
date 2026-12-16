import {
  boolean,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { applications, users } from "./schema";

// No copy of the protocol, uploaded documents, PI contact or conversation.
// The worker can process only the exact revision explicitly requested.
export const advisorySubmissions = mysqlTable(
  "advisory_submissions",
  {
    id: int("id").autoincrement().primaryKey(),
    applicationId: int("applicationId")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    applicantId: int("applicantId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    revision: varchar("revision", { length: 64 }).notNull(),
    reference: varchar("reference", { length: 32 }).notNull(),
    allowAiScreening: boolean("allowAiScreening").notNull(),
    status: mysqlEnum("status", [
      "queued",
      "running",
      "completed",
      "attention",
      "local_only",
      "superseded",
    ]).notNull(),
    attention: text("attention").notNull(),
    reason: varchar("reason", { length: 48 }),
    swarm: text("swarm"),
    feedback: text("feedback"),
    createdAt: timestamp("createdAt").notNull().defaultNow(),
    startedAt: timestamp("startedAt"),
  },
  t => [
    uniqueIndex("advisory_reference").on(t.reference),
    index("advisory_latest").on(t.applicationId, t.id),
    index("advisory_owner").on(t.applicantId, t.id),
    index("advisory_work").on(t.status, t.startedAt, t.id),
  ]
);
export type Advisory = typeof advisorySubmissions.$inferSelect;
