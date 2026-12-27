import { int, mysqlTable, timestamp, varchar } from "drizzle-orm/mysql-core";

export const accountAuthState = mysqlTable("account_auth_state", {
  userId: int("userId").primaryKey(),
  version: int("version").notNull().default(0),
  // Last time the holder proved control of the mailbox through a recovery link.
  mailboxProvenAt: timestamp("mailboxProvenAt"),
});
export const passwordResetTokens = mysqlTable("password_reset_tokens", {
  tokenHash: varchar("tokenHash", { length: 64 }).primaryKey(),
  userId: int("userId").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
});
/** One row per account. The hashes bind both the proof and the code to one address. */
export const emailVerifications = mysqlTable("email_verifications", {
  userId: int("userId").primaryKey(),
  verifiedEmailHash: varchar("verifiedEmailHash", { length: 64 }),
  verifiedAt: timestamp("verifiedAt"),
  codeHash: varchar("codeHash", { length: 64 }),
  codeEmailHash: varchar("codeEmailHash", { length: 64 }),
  codeExpiresAt: timestamp("codeExpiresAt"),
  attempts: int("attempts").notNull().default(0),
});
