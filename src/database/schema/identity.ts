import {
  pgTable,
  uuid,
  text,
  varchar,
  timestamp,
  jsonb,
  unique,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { accountStatusEnum, userRoleEnum } from './enums';

/**
 * Users table (renamed from reserved PostgreSQL keyword `user`).
 * Argon2id password hash is never exposed in API responses or logs.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 100 }).notNull(),
    email: varchar('email', { length: 254 }).notNull(),
    normalizedEmail: varchar('normalized_email', { length: 254 }).notNull(),
    passwordHash: text('password_hash').notNull(),
    avatarUrl: text('avatar_url'),
    accountStatus: accountStatusEnum('account_status').notNull().default('active'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    normalizedEmailUnique: unique('users_normalized_email_unique').on(t.normalizedEmail),
    nameNotBlank: check('users_name_not_blank', sql`char_length(trim(${t.name})) BETWEEN 1 AND 100`),
    emailLowercase: check('users_normalized_email_lower', sql`${t.normalizedEmail} = lower(${t.normalizedEmail})`),
  })
);

/**
 * Explicit RBAC roles per user (`fan` | `admin`).
 */
export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: userRoleEnum('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    userRoleUnique: unique('user_roles_user_role_unique').on(t.userId, t.role),
    userIdx: index('user_roles_user_idx').on(t.userId),
  })
);

/**
 * Immutable audit log for sensitive administrative actions.
 * Never store passwords, JWTs, or secrets in `metadata`.
 */
export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminUserId: uuid('admin_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    action: varchar('action', { length: 100 }).notNull(),
    entityType: varchar('entity_type', { length: 80 }).notNull(),
    entityId: text('entity_id').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  t => ({
    adminCreatedIdx: index('admin_audit_logs_admin_created_idx').on(t.adminUserId, t.createdAt),
    entityIdx: index('admin_audit_logs_entity_idx').on(t.entityType, t.entityId),
  })
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserRole = typeof userRoles.$inferSelect;
export type AdminAuditLog = typeof adminAuditLogs.$inferSelect;
