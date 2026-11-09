import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
export const users = sqliteTable('users', { id: text('id').primaryKey(), name: text('name').notNull(), username: text('username').notNull().unique(), password: text('password').notNull(), salt: text('salt').notNull(), role: text('role').notNull(), created: integer('created').notNull() });
export const sessions = sqliteTable('sessions', { token: text('token').primaryKey(), userId: text('user_id').notNull(), expires: integer('expires').notNull() });
export const visits = sqliteTable('visits', { id: text('id').primaryKey(), userId: text('user_id').notNull(), name: text('name').notNull(), document: text('document').notNull(), phone: text('phone').notNull(), destination: text('destination').notNull(), host: text('host').notNull(), reason: text('reason').notNull(), date: text('date').notNull(), time: text('time').notNull(), endTime: text('end_time').notNull(), status: text('status').notNull(), qrToken: text('qr_token').notNull().unique(), created: integer('created').notNull(), entered: integer('entered'), exited: integer('exited') });
export const attempts = sqliteTable('login_attempts', { key: text('key').primaryKey(), count: integer('count').notNull(), until: integer('until').notNull() });

export function getDb() {
  const db=(env as { DB?: D1Database }).DB;
  if(!db) throw new Error('Banco D1 indisponível: configure o binding DB (veja vite.config.ts).');
  return drizzle(db,{ schema: { users, sessions, visits, attempts } });
}
