import { pgTable, text, boolean, timestamp, index, unique, check, integer } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const time = (name: string) => timestamp(name, { withTimezone: true });
export const authBudget = pgTable("auth_budget", {
  slot: integer("slot").primaryKey(),
  fullAt: time("full_at").notNull(),
}, t => [
  check("budget_slot", sql`${t.slot} BETWEEN 0 AND 393225`),
  check("budget_finite", sql`isfinite(${t.fullAt})`),
  index("budget_expiry").on(t.fullAt),
]);
const base = () => ({
  id: text("id").primaryKey(),
  createdAt: time("created_at").defaultNow().notNull(),
  updatedAt: time("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
});

// Core model names and properties follow Better Auth's getAuthTables().
export const user = pgTable("user", {
  ...base(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
}, t => [check("email_normalized", sql`${t.email} = lower(${t.email})`)]);

const owner = () => text("user_id").notNull().references(() => user.id, { onDelete: "cascade" });
export const session = pgTable("session", {
  ...base(),
  userId: owner(),
  token: text("token").notNull().unique(),
  expiresAt: time("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
}, t => [index("session_owner").on(t.userId), index("session_expiry").on(t.expiresAt)]);

export const account = pgTable("account", {
  ...base(),
  userId: owner(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: time("access_token_expires_at"),
  refreshTokenExpiresAt: time("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
}, t => [
  unique("provider_identity").on(t.providerId, t.accountId),
  unique("owner_provider").on(t.userId, t.providerId),
]);

export const verification = pgTable("verification", {
  ...base(),
  identifier: text("identifier").notNull().unique(),
  value: text("value").notNull(),
  expiresAt: time("expires_at").notNull(),
}, t => [index("verification_expiry").on(t.expiresAt)]);

// Unique bounded slots enforce the cap even under concurrent writes.
export const favorite = pgTable("favorite", {
  ...base(),
  userId: owner(),
  slot: integer("slot").notNull(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  approximate: boolean("approximate").notNull(),
  lng: integer("lng_e6").notNull(),
  lat: integer("lat_e6").notNull(),
}, t => [
  unique("favorite_slot").on(t.userId,t.slot),
  unique("favorite_point").on(t.userId,t.lng,t.lat),
  check("favorite_capacity",sql`${t.slot} BETWEEN 1 AND 50`),
  check("favorite_bounds",sql`${t.lng} BETWEEN -180000000 AND 180000000 AND ${t.lat} BETWEEN -85051129 AND 85051129`),
  check("favorite_label",sql`length(btrim(${t.name})) BETWEEN 1 AND 100 AND length(${t.address}) <= 600`),
]);

export const favoriteBudget = pgTable("favorite_budget", {
  userId: owner().primaryKey(),
  fullAt: time("full_at").notNull(),
});
