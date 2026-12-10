import { index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull().default(''),
  role: text('role').notNull().default('user'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

export const marketplaceDocs = pgTable(
  'marketplace_docs',
  {
    collection: text('collection').notNull(),
    docId: text('doc_id').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.collection, table.docId] }),
    index('marketplace_docs_collection_idx').on(table.collection),
  ],
);

export const marketplaceBlobs = pgTable('marketplace_blobs', {
  name: text('name').primaryKey(),
  contentType: text('content_type').notNull().default('application/octet-stream'),
  dataBase64: text('data_base64').notNull(),
  size: integer('size').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
