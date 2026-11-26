import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';
export const cofreSettings = sqliteTable('cofre_settings', {
 userId: text('user_id').primaryKey().notNull(),
 data: text('data').notNull(),
 version: integer('version').notNull().default(1),
 updatedAt: text('updated_at').notNull(),
});
export const cofreStatements = sqliteTable('cofre_statements', {
 userId: text('user_id').notNull(),
 id: text('id').notNull(),
 cycleKey: text('cycle_key'),
 data: text('data').notNull(),
 version: integer('version').notNull().default(1),
 updatedAt: text('updated_at').notNull(),
}, table => [primaryKey({columns:[table.userId,table.id]})]);
export const cofreMonths = sqliteTable('cofre_months', {
 userId: text('user_id').notNull(),
 month: text('month').notNull(),
 data: text('data').notNull(),
 version: integer('version').notNull().default(1),
 updatedAt: text('updated_at').notNull(),
 operationId: text('operation_id'),
}, table => [primaryKey({columns:[table.userId,table.month]})]);

export const cofreRecurrences = sqliteTable('cofre_recurrences', {
 userId: text('user_id').notNull(),
 id: text('id').notNull(),
 data: text('data').notNull(),
 version: integer('version').notNull().default(1),
 updatedAt: text('updated_at').notNull(),
}, table => [primaryKey({columns:[table.userId,table.id]})]);

export const cofrePluggy = sqliteTable('cofre_pluggy', {
 userId: text('user_id').primaryKey().notNull(),
 data: text('data').notNull(),
 version: integer('version').notNull().default(1),
 updatedAt: text('updated_at').notNull(),
 lockToken: text('lock_token'),
 lockUntil: text('lock_until'),
});
