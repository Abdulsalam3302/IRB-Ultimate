import { boolean, index, int, mysqlTable, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";
import { users } from "./schema";

/** Sensitive authentication state. Never join to user-directory or export queries. */
const account = () => int("userId").notNull().references(() => users.id, { onDelete: "cascade" });

/** Before 0036: one authenticator per account. Kept only so a rollback still works. */
export const nativeStaffTotp = mysqlTable("native_staff_totp", {
  userId: int("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  encryptedSecret: varchar("encryptedSecret", { length: 256 }).notNull(),
  verifiedAt: timestamp("verifiedAt"),
  lastCounter: int("lastCounter"),
  challengeHash: varchar("challengeHash", { length: 64 }),
  challengeUntil: timestamp("challengeUntil"),
});

/** Several people can share one staff account, each with a named authenticator. */
export const staffAuthenticators = mysqlTable("staff_authenticators", {
  id: int("id").autoincrement().primaryKey(),
  userId: account(),
  name: varchar("name", { length: 80 }).notNull(),
  encryptedSecret: varchar("encryptedSecret", { length: 256 }).notNull(),
  lastCounter: int("lastCounter"),
  // False when it was set up before anyone proved control of the account's mailbox.
  mailboxTrusted: boolean("mailboxTrusted").notNull().default(true),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  lastUsedAt: timestamp("lastUsedAt"),
}, t => [uniqueIndex("staff_authenticators_name").on(t.userId, t.name)]);

/** One row per sign-in or setup attempt, so overlapping attempts never collide. */
export const staffTotpChallenges = mysqlTable("staff_totp_challenges", {
  challengeHash: varchar("challengeHash", { length: 64 }).primaryKey(),
  userId: account(),
  encryptedSecret: varchar("encryptedSecret", { length: 256 }),
  name: varchar("name", { length: 80 }),
  approvedByAuthenticatorId: int("approvedByAuthenticatorId"),
  expiresAt: timestamp("expiresAt").notNull(),
}, t => [index("staff_totp_challenges_user").on(t.userId, t.expiresAt)]);

/** A staff session lives exactly as long as its row. Deleting the row ends it. */
export const staffSessions = mysqlTable("staff_sessions", {
  tokenHash: varchar("tokenHash", { length: 64 }).primaryKey(),
  userId: account(),
  authenticatorId: int("authenticatorId"),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  lastSeenAt: timestamp("lastSeenAt").notNull().defaultNow(),
}, t => [index("staff_sessions_user").on(t.userId, t.authenticatorId)]);
