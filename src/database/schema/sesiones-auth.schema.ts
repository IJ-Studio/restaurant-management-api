import { pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';

/**
 * Sesiones del API (`session-<tokenId>` y `revoked-<userId>`) para que sobrevivan a reinicios y
 * despliegues. Migración: `src/database/sql/2026-12-04-sesiones-auth.sql` (la aplica una persona).
 */
export const sesionesAuth = pgTable('sesiones_auth', {
  clave: varchar({ length: 100 }).primaryKey().notNull(),
  valor: text().notNull(),
  expiraEn: timestamp('expira_en', { withTimezone: true, mode: 'string' }),
});
