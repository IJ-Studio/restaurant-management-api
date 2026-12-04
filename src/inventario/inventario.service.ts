import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';

import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import {
  inventarioMermas,
  inventarioMovimientos,
  inventarioOrdenes,
  inventarioProductos,
  inventarioProveedorProducto,
  inventarioProveedores,
  users,
} from '../database/schema/public.schema';
import {
  archivarYBorrar,
  type DatosBaja,
  type TablaArchivable,
} from '../registros-eliminados/archivar';
import type {
  ArticuloOrdenDto,
  OrdenCompraDto,
  ProductoDto,
  ProveedorDto,
} from './inventario.dto';
import { registrarMovimiento } from './movimientos';

/** Para reconocer por nombre los artículos de órdenes antiguas (sin `productId`). */
const igual = (a: string, b: string) =>
  a.trim().localeCompare(b.trim(), 'es', { sensitivity: 'base' }) === 0;

/** Quita lo que no llegó; los importes y cantidades pasan a texto para las columnas numeric. */
function definidos<T extends object>(o: T) {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}
const decimal = (v?: number) => (v === undefined ? undefined : String(v));

function columnasProducto(dto: ProductoDto) {
  return definidos({
    name: dto.name,
    sku: dto.sku === null ? '' : dto.sku,
    category: dto.category,
    unit: dto.unit,
    stock: decimal(dto.stock),
    minStock: decimal(dto.minStock),
    maxStock: decimal(dto.maxStock),
    costPerUnit: decimal(dto.costPerUnit),
    supplier: dto.supplier === null ? '' : dto.supplier,
    active: dto.active,
  });
}

/** Total en centavos para no acumular errores de coma flotante. */
const totalDe = (items: ArticuloOrdenDto[]) =>
  (
    items.reduce((s, i) => s + Math.round(i.quantity * i.unitCost * 100), 0) /
    100
  ).toFixed(2);

@Injectable()
export class InventarioService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ── Productos ───────────────────────────────────────────────────────────────

  productos() {
    return this.db
      .select()
      .from(inventarioProductos)
      .orderBy(asc(inventarioProductos.name));
  }

  async crearProducto(dto: ProductoDto, usuarioId?: number) {
    if (!dto.name || !dto.category)
      throw new BadRequestException('Escribe el nombre y la categoría.');
    return this.db.transaction(async (tx) => {
      const [fila] = await tx
        .insert(inventarioProductos)
        .values({
          ...columnasProducto(dto),
          name: dto.name!,
          category: dto.category!,
        })
        .returning();
      if (Number(fila.stock) > 0)
        await registrarMovimiento(tx, {
          productoId: fila.id,
          tipo: 'ajuste',
          cantidad: Number(fila.stock),
          existencias: fila.stock,
          motivo: 'Existencias iniciales',
          usuarioId,
        });
      return fila;
    });
  }

  /** Si cambian las existencias, queda un ajuste en el historial con la diferencia. */
  async actualizarProducto(
    id: number,
    dto: ProductoDto,
    usuarioId?: number,
    motivo?: string,
  ) {
    const cambios = columnasProducto(dto);
    if (Object.keys(cambios).length === 0)
      throw new BadRequestException('No hay cambios que guardar.');
    return this.db.transaction(async (tx) => {
      const [antes] = await tx
        .select({ stock: inventarioProductos.stock })
        .from(inventarioProductos)
        .where(eq(inventarioProductos.id, id))
        .for('update');
      if (!antes) throw new NotFoundException('El producto no existe.');
      const [fila] = await tx
        .update(inventarioProductos)
        .set({ ...cambios, lastUpdated: sql`now()` })
        .where(eq(inventarioProductos.id, id))
        .returning();
      const diferencia = Number(fila.stock) - Number(antes.stock);
      if (Math.abs(diferencia) >= 0.0005)
        await registrarMovimiento(tx, {
          productoId: id,
          tipo: 'ajuste',
          cantidad: diferencia,
          existencias: fila.stock,
          motivo: motivo?.trim() || 'Ajuste manual',
          usuarioId,
        });
      return fila;
    });
  }

  /** Fija las existencias contadas (inventario físico). */
  async ajustarExistencias(
    id: number,
    stock: number,
    usuarioId?: number,
    motivo?: string,
  ) {
    return this.actualizarProducto(
      id,
      { stock },
      usuarioId,
      motivo?.trim() || 'Conteo físico',
    );
  }

  /** Historial de existencias, lo más reciente primero (de un producto o de todos). */
  movimientos(productoId?: number) {
    return this.db
      .select({
        id: inventarioMovimientos.id,
        productoId: inventarioMovimientos.productoId,
        producto: inventarioProductos.name,
        unidad: inventarioProductos.unit,
        tipo: inventarioMovimientos.tipo,
        cantidad: inventarioMovimientos.cantidad,
        existencias: inventarioMovimientos.existencias,
        referencia: inventarioMovimientos.referencia,
        motivo: inventarioMovimientos.motivo,
        usuario: sql<
          string | null
        >`nullif(trim(concat_ws(' ', ${users.name}, ${users.lastname})), '')`,
        creadoEn: inventarioMovimientos.creadoEn,
      })
      .from(inventarioMovimientos)
      .innerJoin(
        inventarioProductos,
        eq(inventarioProductos.id, inventarioMovimientos.productoId),
      )
      .leftJoin(users, eq(users.id, inventarioMovimientos.usuarioId))
      .where(
        productoId
          ? eq(inventarioMovimientos.productoId, productoId)
          : undefined,
      )
      .orderBy(
        desc(inventarioMovimientos.creadoEn),
        desc(inventarioMovimientos.id),
      )
      .limit(300);
  }

  // ── Proveedores ─────────────────────────────────────────────────────────────

  proveedores() {
    return this.db
      .select()
      .from(inventarioProveedores)
      .orderBy(asc(inventarioProveedores.name));
  }

  async crearProveedor(dto: ProveedorDto) {
    if (!dto.name) throw new BadRequestException('Escribe el nombre.');
    const [fila] = await this.db
      .insert(inventarioProveedores)
      .values({
        ...definidos(dto),
        name: dto.name,
      } as typeof inventarioProveedores.$inferInsert)
      .returning();
    return fila;
  }

  async actualizarProveedor(id: number, dto: ProveedorDto) {
    const cambios = definidos(dto);
    if (Object.keys(cambios).length === 0)
      throw new BadRequestException('No hay cambios que guardar.');
    const [fila] = await this.db
      .update(inventarioProveedores)
      .set(cambios as Partial<typeof inventarioProveedores.$inferInsert>)
      .where(eq(inventarioProveedores.id, id))
      .returning();
    if (!fila) throw new NotFoundException('El proveedor no existe.');
    return fila;
  }

  // ── Órdenes de compra ───────────────────────────────────────────────────────

  ordenes() {
    return this.db
      .select()
      .from(inventarioOrdenes)
      .orderBy(desc(inventarioOrdenes.createdAt));
  }

  private async nombreProveedor(supplierId?: number | null) {
    if (!supplierId) return '';
    const [p] = await this.db
      .select({ name: inventarioProveedores.name })
      .from(inventarioProveedores)
      .where(eq(inventarioProveedores.id, supplierId));
    if (!p) throw new BadRequestException('El proveedor no existe.');
    return p.name;
  }

  /**
   * Recibir la orden: cada artículo suma lo comprado a su producto y deja su costo como el costo por
   * unidad vigente; cada entrada queda en el historial con el folio. Va en la transacción que marca
   * la orden como recibida, así se aplica una sola vez. Un artículo que no está en el inventario o
   * con otra unidad detiene todo (nada a medias).
   */
  private async recibir(
    tx: Pick<DrizzleDB, 'select' | 'update' | 'insert'>,
    orden: { folio: string; items: unknown },
    usuarioId?: number,
  ) {
    const items = (orden.items ?? []) as ArticuloOrdenDto[];
    const productos = await tx
      .select({
        id: inventarioProductos.id,
        name: inventarioProductos.name,
        unit: inventarioProductos.unit,
      })
      .from(inventarioProductos);
    const lineas = items
      .filter((i) => Number(i.quantity) > 0)
      .map((i) => {
        const p = i.productId
          ? productos.find((x) => x.id === i.productId)
          : productos.find((x) => igual(x.name, i.productName));
        if (!p)
          throw new BadRequestException(
            `«${i.productName}» no está en el inventario: elígelo de la lista antes de recibir la orden.`,
          );
        if (!igual(p.unit, i.unit))
          throw new BadRequestException(
            `«${p.name}» se lleva en ${p.unit} en el inventario; la orden dice ${i.unit}. Corrige la unidad antes de recibirla.`,
          );
        return { p, i };
      });
    for (const { p, i } of lineas) {
      const [fila] = await tx
        .update(inventarioProductos)
        .set({
          stock: sql`${inventarioProductos.stock} + ${String(i.quantity)}`,
          ...(i.unitCost > 0 ? { costPerUnit: String(i.unitCost) } : {}),
          lastUpdated: sql`now()`,
        })
        .where(eq(inventarioProductos.id, p.id))
        .returning({ stock: inventarioProductos.stock });
      await registrarMovimiento(tx, {
        productoId: p.id,
        tipo: 'entrada',
        cantidad: Number(i.quantity),
        existencias: fila.stock,
        referencia: orden.folio,
        motivo: 'Orden de compra recibida',
        usuarioId,
      });
    }
  }

  async crearOrden(dto: OrdenCompraDto, usuarioId?: number) {
    const items = dto.items ?? [];
    // Mismas reglas y mensajes que el formulario (esquemaOrdenCompra); la edición sigue siendo parcial.
    if (!dto.supplierId) throw new BadRequestException('Elige un proveedor.');
    if (items.length === 0)
      throw new BadRequestException('Añade al menos un producto.');
    const supplierName = await this.nombreProveedor(dto.supplierId);
    // Folio legible a partir del id (OC-00042), en la misma transacción que el alta.
    return this.db.transaction(async (tx) => {
      const [nueva] = await tx
        .insert(inventarioOrdenes)
        .values({
          folio: 'OC-PENDIENTE',
          supplierId: dto.supplierId ?? null,
          supplierName,
          status: dto.status ?? 'borrador',
          items,
          receivedAt:
            dto.status === 'recibida' ? new Date().toISOString() : null,
          total: totalDe(items),
          expectedAt: dto.expectedAt ?? null,
          notes: dto.notes ?? null,
        })
        .returning({ id: inventarioOrdenes.id });
      const [fila] = await tx
        .update(inventarioOrdenes)
        .set({
          folio: sql`'OC-' || lpad(${inventarioOrdenes.id}::text, 5, '0')`,
        })
        .where(eq(inventarioOrdenes.id, nueva.id))
        .returning();
      if (fila.status === 'recibida') await this.recibir(tx, fila, usuarioId);
      return fila;
    });
  }

  async actualizarOrden(id: number, dto: OrdenCompraDto, usuarioId?: number) {
    const [actual] = await this.db
      .select()
      .from(inventarioOrdenes)
      .where(eq(inventarioOrdenes.id, id));
    if (!actual) throw new NotFoundException('La orden no existe.');
    if (actual.status === 'recibida')
      throw new ConflictException(
        'La orden ya se recibió: no se puede cambiar.',
      );
    const cambios: Partial<typeof inventarioOrdenes.$inferInsert> = definidos({
      status: dto.status,
      expectedAt: dto.expectedAt,
      notes: dto.notes,
    });
    if (dto.supplierId !== undefined) {
      cambios.supplierId = dto.supplierId;
      cambios.supplierName = await this.nombreProveedor(dto.supplierId);
    }
    if (dto.items) {
      cambios.items = dto.items;
      cambios.total = totalDe(dto.items);
    }
    if (dto.status === 'recibida')
      cambios.receivedAt = new Date().toISOString();
    if (Object.keys(cambios).length === 0)
      throw new BadRequestException('No hay cambios que guardar.');
    return this.db.transaction(async (tx) => {
      // Solo si sigue sin recibir: dos «recibir» a la vez no suman dos veces.
      const [fila] = await tx
        .update(inventarioOrdenes)
        .set(cambios)
        .where(
          and(
            eq(inventarioOrdenes.id, id),
            ne(inventarioOrdenes.status, 'recibida'),
          ),
        )
        .returning();
      if (!fila)
        throw new ConflictException(
          'La orden ya se recibió: no se puede cambiar.',
        );
      if (fila.status === 'recibida') await this.recibir(tx, fila, usuarioId);
      return fila;
    });
  }

  // ── Mermas (historial completo para el admin) ───────────────────────────────

  mermas() {
    return this.db
      .select()
      .from(inventarioMermas)
      .orderBy(desc(inventarioMermas.createdAt))
      .limit(500);
  }

  // ── Bajas ───────────────────────────────────────────────────────────────────

  /** Archiva y borra; si otra tabla lo usa (mermas, órdenes), 409 con lo que conviene hacer. */
  async eliminar(tabla: TablaArchivable, id: number, baja: DatosBaja) {
    // Los vínculos proveedor-producto se borran en cascada y no se archivan: con vínculos, 409
    // (desactivarlo los conserva). Así una restauración no devuelve un registro a medias.
    if (
      tabla === 'inventario_productos' ||
      tabla === 'inventario_proveedores'
    ) {
      const columna =
        tabla === 'inventario_productos'
          ? inventarioProveedorProducto.productoId
          : inventarioProveedorProducto.proveedorId;
      const [vinculo] = await this.db
        .select({ id: inventarioProveedorProducto.id })
        .from(inventarioProveedorProducto)
        .where(eq(columna, id))
        .limit(1);
      if (vinculo)
        throw new ConflictException(
          'Está ligado a proveedores o productos: desactívalo en lugar de eliminarlo.',
        );
    }
    try {
      if ((await archivarYBorrar(this.db, tabla, id, baja)) === 0)
        throw new NotFoundException('El registro no existe.');
    } catch (error: unknown) {
      const e = error as { code?: string; cause?: { code?: string } };
      if (e?.code === '23503' || e?.cause?.code === '23503')
        throw new ConflictException(
          'Tiene historial (mermas u órdenes): desactívalo en lugar de eliminarlo.',
        );
      throw error;
    }
    return { success: true as const };
  }
}
