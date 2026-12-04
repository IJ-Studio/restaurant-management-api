import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import { inventarioMovimientos } from '../database/schema/public.schema';

export const TIPOS_MOVIMIENTO = [
  'entrada',
  'merma',
  'ajuste',
  'venta',
  'devolucion',
] as const;
export type TipoMovimiento = (typeof TIPOS_MOVIMIENTO)[number];

/** Anota un cambio de existencias. Va en la misma transacción que el cambio. */
export function registrarMovimiento(
  db: Pick<DrizzleDB, 'insert'>,
  m: {
    productoId: number;
    tipo: TipoMovimiento;
    /** Con signo: positivo entra, negativo sale. */
    cantidad: number;
    existencias: string | number;
    referencia?: string | null;
    motivo?: string | null;
    usuarioId?: number | null;
  },
) {
  return db.insert(inventarioMovimientos).values({
    productoId: m.productoId,
    tipo: m.tipo,
    cantidad: m.cantidad.toFixed(3),
    existencias: Number(m.existencias).toFixed(3),
    referencia: m.referencia ?? null,
    motivo: m.motivo ?? null,
    usuarioId: m.usuarioId ?? null,
  });
}
