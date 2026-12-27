import { int, mysqlEnum, mysqlTable, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/** An institution that runs its own review committee on the platform. */
export const institutions = mysqlTable("institutions", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 200 }).notNull(),
  nameAr: varchar("nameAr", { length: 200 }),
  kind: varchar("kind", { length: 24 }).notNull(),
  city: varchar("city", { length: 120 }),
  country: varchar("country", { length: 120 }),
  committeeName: varchar("committeeName", { length: 200 }),
  ncbeReference: varchar("ncbeReference", { length: 200 }),
  contactRole: varchar("contactRole", { length: 140 }).notNull(),
  contactEmail: varchar("contactEmail", { length: 320 }).notNull(),
  contactPhone: varchar("contactPhone", { length: 36 }),
  status: mysqlEnum("institutionStatus", ["pending", "active", "suspended", "rejected"]).default("pending").notNull(),
  requestedByUserId: int("requestedByUserId").notNull(),
  decidedByUserId: int("decidedByUserId"),
  decidedAt: timestamp("decidedAt"),
  decisionNote: varchar("decisionNote", { length: 1000 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
export type Institution = typeof institutions.$inferSelect;

/** Fair, bounded invitations. `attempt` counts emails to one person for one round. */
export const reviewInvitations = mysqlTable("review_invitations", {
  id: int("id").autoincrement().primaryKey(),
  applicationId: int("applicationId").notNull(),
  round: int("round").notNull(),
  userId: int("userId").notNull(),
  attempt: int("attempt").notNull(),
  wave: int("wave").notNull(),
  seat: varchar("seat", { length: 16 }).notNull(),
  sentAt: timestamp("sentAt").defaultNow().notNull(),
}, t => [uniqueIndex("review_invitation_once").on(t.applicationId, t.round, t.userId, t.attempt)]);
