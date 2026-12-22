import {
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";
import { applications } from "./schema";

// The parent application is the serialization point. The durable history lives
// in audit_log even when a claim expires or a new round starts.
export const workClaims = mysqlTable("committee_work", {
  applicationId: int("applicationId")
    .primaryKey()
    .references(() => applications.id, { onDelete: "cascade" }),
  round: int("round").notNull(),
  token: varchar("token", { length: 36 }).notNull(),
  userId: int("userId").notNull(),
  state: mysqlEnum("workState", ["claimed", "held", "archived"]).notNull(),
  reason: text("reason"),
  expiresAt: timestamp("expiresAt"),
});
