import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
export const entries = sqliteTable("entries", {
  id: text("id").primaryKey(), userId: text("user_id").notNull(), kind: text("kind").notNull(), data: text("data").notNull(),
  revision: integer("revision").notNull().default(1), updatedAt: text("updated_at").notNull(),
}, table => [index("idx_entries_user_kind").on(table.userId, table.kind)]);
export const receipts = sqliteTable('mutation_receipts', { id:text('id').primaryKey(), userId:text('user_id').notNull(), bodyHash:text('body_hash').notNull(), response:text('response').notNull(), createdAt:text('created_at').notNull() }, t=>[index('idx_receipts_user').on(t.userId)]);
export const integrations = sqliteTable('integrations', { userId:text('user_id').primaryKey(), url:text('url').notNull(), checkedAt:text('checked_at').notNull() });
export const pushSubscriptions = sqliteTable('push_subscriptions', { id:text('id').primaryKey(), userId:text('user_id').notNull(), endpoint:text('endpoint').notNull(), data:text('data').notNull(), createdAt:text('created_at').notNull() }, t=>[index('idx_push_user').on(t.userId)]);
export const pushDeliveries = sqliteTable('push_deliveries', { id:text('id').primaryKey(), status:text('status').notNull(), at:text('at').notNull(), detail:text('detail').notNull().default('') });
export const runtimeState = sqliteTable('runtime_state', { id:text('id').primaryKey(), value:text('value').notNull() });

export const inboundRows=sqliteTable('inbound_rows',{id:text('id').primaryKey(),userId:text('user_id').notNull(),taskId:text('task_id').notNull(),fingerprint:text('fingerprint').notNull(),updatedAt:text('updated_at').notNull()},t=>[index('idx_inbound_owner').on(t.userId)]);
