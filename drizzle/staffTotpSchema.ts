import { int, mysqlTable, timestamp, varchar } from "drizzle-orm/mysql-core";
import { users } from "./schema";

/** Sensitive authentication state. Never join to user-directory or export queries. */
export const nativeStaffTotp = mysqlTable("native_staff_totp", {
  userId: int("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  encryptedSecret: varchar("encryptedSecret", { length: 256 }).notNull(),
  verifiedAt: timestamp("verifiedAt"),
  lastCounter: int("lastCounter"),
  challengeHash: varchar("challengeHash", { length: 64 }),
  challengeUntil: timestamp("challengeUntil"),
});
