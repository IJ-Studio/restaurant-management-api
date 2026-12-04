import { BadRequestException } from '@nestjs/common';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';

import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import {
  inventarioProductos,
  ordenes,
  ordenItems,
  platillos,
} from '../database/schema/public.schema';

type Db = Pick<DrizzleDB, 'select' | 'update'>;
type Linea = { platilloId: number; cantidad: number };

/** Suma por producto de inventario lo que piden los platillos ligados (cajitas). */
async function porProducto(db: Db, lineas: Linea[]) {
  const ids = [...new Set(lineas.map((l) => l.platilloId))];
  if (ids.length === 0)
    return new Map<number, { cantidad: number; nombre: string }>();
  const ligados = await db
    .select({
      id: platillos.id,
      nombre: platillos.nombre,
      productoId: platillos.inventarioProductoId,
    })
    .from(platillos)
    .where(inArray(platillos.id, ids));
  const total = new Map<number, { cantidad: number; nombre: string }>();
  for (const l of lineas) {
    const p = ligados.find((x) => x.id === l.platilloId);
    if (!p?.productoId) continue;
    const previo = total.get(p.productoId);
    total.set(p.productoId, {
      cantidad: (previo?.cantidad ?? 0) + l.cantidad,
      nombre: previo?.nombre ?? p.nombre,
    });
  }
  return total;
}

const agotado = (nombre: string) =>
  new BadRequestException(`${nombre} se agotó por ahora.`);

/** Antes de añadir al pedido: cada platillo ligado tiene existencias para lo que se pide. */
export async function verificarExistencias(db: Db, lineas: Linea[]) {
  const total = await porProducto(db, lineas);
  if (total.size === 0) return;
  const productos = await db
    .select({ id: inventarioProductos.id, stock: inventarioProductos.stock })
    .from(inventarioProductos)
    .where(inArray(inventarioProductos.id, [...total.keys()]));
  for (const [id, { cantidad, nombre }] of total) {
    const p = productos.find((x) => x.id === id);
    if (!p || Number(p.stock) < cantidad) throw agotado(nombre);
  }
}

async function lineasDe(db: Db, ordenId: string): Promise<Linea[]> {
  return db
    .select({
      platilloId: ordenItems.platilloId,
      cantidad: ordenItems.cantidad,
    })
    .from(ordenItems)
    .where(eq(ordenItems.ordenId, ordenId));
}

/**
 * Resta del inventario lo que lleva el pedido, una sola vez (`inventario_descontado`). Va dentro
 * de la transacción del cambio de estado. Estricto: si falta, lanza y no resta nada (la
 * transacción se deshace). No estricto (pago ya cobrado): resta hasta llegar a 0.
 */
export async function descontarExistencias(
  tx: Db,
  ordenId: string,
  estricto = true,
) {
  const [orden] = await tx
    .select({ hecho: ordenes.inventarioDescontado })
    .from(ordenes)
    .where(eq(ordenes.id, ordenId));
  if (!orden || orden.hecho) return;
  const total = await porProducto(tx, await lineasDe(tx, ordenId));
  for (const [id, { cantidad, nombre }] of total) {
    const n = String(cantidad);
    const filas = await tx
      .update(inventarioProductos)
      .set({
        stock: estricto
          ? sql`${inventarioProductos.stock} - ${n}`
          : sql`greatest(${inventarioProductos.stock} - ${n}, 0)`,
        lastUpdated: sql`now()`,
      })
      .where(
        estricto
          ? and(
              eq(inventarioProductos.id, id),
              gte(inventarioProductos.stock, n),
            )
          : eq(inventarioProductos.id, id),
      )
      .returning({ id: inventarioProductos.id });
    if (estricto && filas.length === 0) throw agotado(nombre);
  }
  await tx
    .update(ordenes)
    .set({ inventarioDescontado: true })
    .where(eq(ordenes.id, ordenId));
}

/** Al cancelar: devuelve al inventario lo que el pedido había restado. */
export async function devolverExistencias(tx: Db, ordenId: string) {
  const [orden] = await tx
    .select({ hecho: ordenes.inventarioDescontado })
    .from(ordenes)
    .where(eq(ordenes.id, ordenId));
  if (!orden?.hecho) return;
  const total = await porProducto(tx, await lineasDe(tx, ordenId));
  for (const [id, { cantidad }] of total) {
    await tx
      .update(inventarioProductos)
      .set({
        stock: sql`${inventarioProductos.stock} + ${String(cantidad)}`,
        lastUpdated: sql`now()`,
      })
      .where(eq(inventarioProductos.id, id));
  }
  await tx
    .update(ordenes)
    .set({ inventarioDescontado: false })
    .where(eq(ordenes.id, ordenId));
}
