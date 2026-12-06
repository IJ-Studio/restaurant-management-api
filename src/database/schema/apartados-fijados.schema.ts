import {
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

import { users } from './public.schema';

/**
 * Apartados de la barra lateral que cada persona fijó (clave del apartado y su orden). Se guarda por
 * usuario para que la app móvil los comparta. La migración vive en
 * `src/database/sql/2026-12-05-apartados-fijados.sql` y la aplica una persona.
 */
export const apartadosFijados = pgTable(
  'apartados_fijados',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clave: text().notNull(),
    orden: smallint().notNull(),
    creadoEn: timestamp('creado_en', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.clave] }),
    index('idx_apartados_fijados_user_orden').on(table.userId, table.orden),
  ],
);
