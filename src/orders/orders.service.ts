import { getPgErrorCode, resumenError } from '../common/database/pg-errors';
import { ReglasService } from '../reglas/reglas.service';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Inject,
  Logger,
  InternalServerErrorException,
} from '@nestjs/common';
import { DRIZZLE } from '../../src/database/drizzle/constants';
import type { DrizzleDB } from '../../src/database/drizzle/drizzle.provider';
import { eq, and, desc, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { CreateOrderMesaDto } from './dto/create-order-mesa.dto';
import {
  ordenes,
  ordenItems,
  platillos,
  clientes,
  mesas,
  pagos,
  restaurante,
} from '../../src/database/schema/public.schema';
import { diaLocal } from '../reglas/horario';

import { users } from '../../src/database/schema/public.schema';
import { ROLES, STAFF_ROLES } from '../common/constants/roles';
import {
  descontarExistencias,
  devolverExistencias,
  verificarExistencias,
} from './existencias';

/** Quienes confirman en la mesa un pedido del cliente: el piso y el admin. */
const CONFIRMAN_EN_MESA: number[] = [ROLES.ADMIN, ROLES.MESERO, ROLES.CAJERO];

import type { InferSelectModel } from 'drizzle-orm';

export type OrderRequester = { id: number; roleId: number };

type Platillo = InferSelectModel<typeof platillos>;

type OrdenMesaAgrupada = {
  id: string;
  mesaId: string;
  estatus: string | null;
  total: string | null;
  tiempoApertura: string | null;
  confirmadoMeseroEn: string | null;
  confirmadoClienteEn: string | null;
  ordenItems: Array<{
    id: number;
    cantidad: number;
    precioUnitario: string;
    platillo: { nombre: string | null; imagenUrl: string | null };
  }>;
};

type OrdenDomicilioAgrupada = {
  id: string;
  estatus: string | null;
  total: string | null;
  creadoEn: string | null;
  items: Array<{
    id: number;
    cantidad: number;
    precio: string;
    nombre: string | null;
  }>;
};

type OrdenReciente = {
  id: string;
  customer: string;
  /** Mesero que levantó el pedido (vacío en pedidos del cliente desde la web). */
  waiter: string | null;
  guests: number;
  time: string;
  item: string;
  table: string;
  status: string | null;
  total: number;
  /** Lo ya cobrado (una cuenta dividida puede ir a medias): la caja muestra lo que falta. */
  pagado: number;
  /** Hora de apertura en ISO 8601 (la app calcula tiempos de espera). */
  openedAt: string | null;
  /** Todos los platillos del pedido (cocina los necesita para preparar). */
  items: Array<{ nombre: string; cantidad: number; notas: string | null }>;
  /** Nota general para cocina. */
  notasCocina: string | null;
  tipo: string;
  /** Mesero que confirmó el pedido en la mesa y cuándo; luego, cuándo lo confirmó el cliente. */
  confirmadoPor: string | null;
  confirmadoMeseroEn: string | null;
  confirmadoClienteEn: string | null;
};

type ItemPedido = {
  platilloId: number;
  cantidad: number;
  notas?: string | null;
};

/** Datos del pedido que manda el personal desde la app (todos opcionales). */
type DatosMesa = {
  atendidoPor?: number;
  numComensales?: number;
  notasCocina?: string;
};

/**
 * Esta ruta no tiene ValidationPipe (la web manda campos de más), así que los campos nuevos se
 * limpian aquí: texto recortado y con tope, comensales entero entre 1 y 50.
 */
function texto(valor: unknown, max: number): string | undefined {
  if (typeof valor !== 'string') return undefined;
  const limpio = valor.trim().slice(0, max);
  return limpio || undefined;
}

function comensales(valor: unknown): number | undefined {
  const n = Number(valor);
  return Number.isInteger(n) && n >= 1 && n <= 50 ? n : undefined;
}

/**
 * Un error que no es de reglas: los de Postgres con código los traduce el filtro global (400, 409,
 * 422); el resto es un 500 genérico. Antes el mensaje interno (la consulta y sus parámetros) llegaba al
 * cliente dentro de un 400.
 */
export function errorSinDetalle(error: unknown, mensaje: string): unknown {
  return getPgErrorCode(error)
    ? error
    : new InternalServerErrorException(mensaje);
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly reglas: ReglasService,
  ) {}

  private async resolverClienteId(usuarioId: number): Promise<string> {
    const [clienteExistente] = await this.db
      .select()
      .from(clientes)
      .where(eq(clientes.userId, usuarioId))
      .limit(1);

    if (clienteExistente) return clienteExistente.id;

    const [nuevoCliente] = await this.db
      .insert(clientes)
      .values({ userId: usuarioId })
      .returning();

    return nuevoCliente.id;
  }

  private async buscarClienteId(
    usuarioId: number,
  ): Promise<string | undefined> {
    const [cliente] = await this.db
      .select()
      .from(clientes)
      .where(eq(clientes.userId, usuarioId))
      .limit(1);

    return cliente?.id;
  }

  /** El personal puede operar cualquier pedido; un cliente solo el suyo. */
  private async verificarAccesoOrden(
    orden: { clienteId: string | null },
    requester: OrderRequester,
  ): Promise<void> {
    if (STAFF_ROLES.includes(requester.roleId)) return;

    const clienteId = await this.buscarClienteId(requester.id);
    if (!clienteId || orden.clienteId !== clienteId) {
      throw new NotFoundException('La orden no existe.');
    }
  }

  private async resolverMesaId(numero: string): Promise<number> {
    const numeroNormalizado = numero.trim();

    const [mesa] = await this.db
      .select()
      .from(mesas)
      .where(
        sql`trim(lower(${mesas.numero})) = trim(lower(${numeroNormalizado}))`,
      )
      .limit(1);

    if (!mesa) {
      throw new NotFoundException(
        `La mesa número "${numero}" no está registrada en la tabla "mesas". Verifica que exista una fila con ese numero.`,
      );
    }
    if (!mesa.activa) {
      throw new BadRequestException(
        `La mesa número ${numero} no está disponible actualmente.`,
      );
    }
    return mesa.id;
  }

  // FIX (nuevo): helper compartido por agregarACarritoDomicilio,
  // agregarACarritoMesa y eliminarItemOrden. Antes cada uno repetía la
  // misma lógica de sumar subtotales y actualizar la orden.
  private async recalcularTotalOrden(ordenId: string): Promise<string> {
    const itemsDeLaOrden = await this.db
      .select()
      .from(ordenItems)
      .where(eq(ordenItems.ordenId, ordenId));

    const nuevoTotal = itemsDeLaOrden.reduce(
      (acc, it) => acc + parseFloat(it.subtotal ?? '0'),
      0,
    );

    await this.db
      .update(ordenes)
      .set({ subtotal: nuevoTotal.toString(), total: nuevoTotal.toString() })
      .where(eq(ordenes.id, ordenId));

    return nuevoTotal.toString();
  }

  /**
   * Reglas del pedido (Fase 3), con los mismos mensajes que muestra la app: platillos que existen y
   * están disponibles, cantidades enteras dentro del máximo y, en una mesa, cocina abierta.
   */
  private async validarPedido(
    items: ItemPedido[],
    platillosMap: Map<number, typeof platillos.$inferSelect>,
    esDomicilio: boolean,
  ): Promise<void> {
    const { pedidos } = await this.reglas.obtener();
    for (const item of items) {
      const platillo = platillosMap.get(item.platilloId);
      if (!platillo) {
        throw new NotFoundException(
          'Un platillo del pedido ya no está en la carta.',
        );
      }
      if (platillo.disponible === false) {
        throw new BadRequestException(
          `${platillo.nombre} no está disponible por ahora.`,
        );
      }
      if (
        !Number.isInteger(item.cantidad) ||
        item.cantidad < 1 ||
        item.cantidad > pedidos.cantidadMaxPorPlatillo
      ) {
        throw new BadRequestException(
          `La cantidad de cada platillo debe ser de 1 a ${pedidos.cantidadMaxPorPlatillo}.`,
        );
      }
    }
    await verificarExistencias(this.db, items);
    // El carrito a domicilio se valida al pagar; un pedido de mesa va directo a cocina.
    if (!esDomicilio) await this.reglas.validarCocinaAbierta();
  }

  async createOrderMesa(
    dto: CreateOrderMesaDto,
    usuarioId: number,
    roleId?: number,
  ) {
    const listaItems: ItemPedido[] = dto.items?.length
      ? dto.items.map((i) => ({
          platilloId: i.platilloId,
          cantidad: i.cantidad,
          notas: texto(i.notas, 200) ?? null,
        }))
      : dto.platilloId
        ? [{ platilloId: dto.platilloId, cantidad: dto.cantidad ?? 1 }]
        : [];
    // Si lo levanta el personal, queda registrado quién atendió la mesa (ventas por mesero).
    const esPersonal = roleId !== undefined && STAFF_ROLES.includes(roleId);
    const datosMesa: DatosMesa = {
      atendidoPor: esPersonal ? usuarioId : undefined,
      numComensales: comensales(dto.numComensales),
      notasCocina: texto(dto.notasCocina, 500),
    };

    if (!listaItems.length) {
      throw new BadRequestException('Debes especificar al menos un platillo.');
    }

    const platillosIds = listaItems.map((i) => i.platilloId);
    const dbPlatillos = await this.db
      .select()
      .from(platillos)
      .where(inArray(platillos.id, platillosIds));

    if (!dbPlatillos.length) {
      throw new NotFoundException(
        'No se encontraron los platillos especificados.',
      );
    }
    const platillosMap = new Map(dbPlatillos.map((p) => [p.id, p]));
    const esDomicilio = !dto.mesa;
    await this.validarPedido(listaItems, platillosMap, esDomicilio);

    const clienteId = await this.resolverClienteId(usuarioId);

    try {
      if (esDomicilio) {
        return await this.agregarACarritoDomicilio(
          clienteId,
          listaItems,
          platillosMap,
        );
      }

      const mesaDbId = await this.resolverMesaId(dto.mesa!);
      return await this.agregarACarritoMesa(
        clienteId,
        mesaDbId,
        dto.mesa!,
        listaItems,
        platillosMap,
        datosMesa,
      );
    } catch (error: unknown) {
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      this.logger.error(`createOrderMesa: ${resumenError(error)}`);
      throw errorSinDetalle(
        error,
        'No se pudo procesar el pedido. Intenta de nuevo.',
      );
    }
  }

  // FIX (reescrito): ya NO se crea una orden nueva por cada producto
  // agregado. Ahora se busca (o crea) la orden 'pendiente' de esa mesa +
  // cliente, igual que ya hacía agregarACarritoDomicilio, y se acumulan
  // los productos ahí. La orden solo se manda a cocina cuando el cliente
  // presiona "Confirmar" (ver confirmarOrdenMesa).
  private async agregarACarritoMesa(
    clienteId: string,
    mesaDbId: number,
    mesaNumero: string,
    listaItems: ItemPedido[],
    platillosMap: Map<number, Platillo>,
    datosMesa: DatosMesa = {},
  ) {
    const [ordenExistente] = await this.db
      .select()
      .from(ordenes)
      .where(
        and(
          eq(ordenes.clienteId, clienteId),
          eq(ordenes.mesaId, mesaDbId),
          eq(ordenes.tipo, 'mesa'),
          eq(ordenes.estatus, 'pendiente'),
        ),
      )
      .limit(1);

    let ordenId: string;
    if (ordenExistente) {
      ordenId = ordenExistente.id;
      const cambios = {
        ...(datosMesa.atendidoPor
          ? { atendidoPor: datosMesa.atendidoPor }
          : {}),
        ...(datosMesa.numComensales
          ? { numComensales: datosMesa.numComensales }
          : {}),
        ...(datosMesa.notasCocina
          ? { notasCocina: datosMesa.notasCocina }
          : {}),
      };
      if (Object.keys(cambios).length > 0) {
        await this.db
          .update(ordenes)
          .set(cambios)
          .where(eq(ordenes.id, ordenId));
      }
    } else {
      const [nuevaOrden] = await this.db
        .insert(ordenes)
        .values({
          tipo: 'mesa',
          mesaId: mesaDbId,
          clienteId,
          estatus: 'pendiente',
          subtotal: '0',
          total: '0',
          numComensales: datosMesa.numComensales ?? 1,
          atendidoPor: datosMesa.atendidoPor ?? null,
          notasCocina: datosMesa.notasCocina ?? null,
        })
        .returning();
      ordenId = nuevaOrden.id;
    }

    for (const item of listaItems) {
      const platilloInfo = platillosMap.get(item.platilloId);
      if (!platilloInfo) {
        throw new NotFoundException(
          `El platillo con ID ${item.platilloId} no existe.`,
        );
      }
      const precioUnitario = parseFloat(platilloInfo.precio.toString());

      // Mismo platillo con la misma nota se acumula; con otra nota va en su propia línea
      // para que cocina vea "2 sin cebolla" y "1 normal" por separado.
      const notas = item.notas ?? null;
      const [itemExistente] = await this.db
        .select()
        .from(ordenItems)
        .where(
          and(
            eq(ordenItems.ordenId, ordenId),
            eq(ordenItems.platilloId, item.platilloId),
            notas === null
              ? sql`${ordenItems.notas} IS NULL`
              : eq(ordenItems.notas, notas),
          ),
        )
        .limit(1);

      if (itemExistente) {
        const nuevaCantidad = itemExistente.cantidad + item.cantidad;
        await this.db
          .update(ordenItems)
          .set({
            cantidad: nuevaCantidad,
            subtotal: (nuevaCantidad * precioUnitario).toString(),
          })
          .where(eq(ordenItems.id, itemExistente.id));
      } else {
        await this.db.insert(ordenItems).values({
          ordenId,
          platilloId: item.platilloId,
          cantidad: item.cantidad,
          precioUnitario: precioUnitario.toString(),
          subtotal: (item.cantidad * precioUnitario).toString(),
          notas,
        });
      }
    }

    const totalActualizado = await this.recalcularTotalOrden(ordenId);

    return {
      success: true,
      message: 'Producto agregado a tu pedido de mesa.',
      ordenId,
      mesaId: mesaNumero,
      total: totalActualizado,
    };
  }

  private async agregarACarritoDomicilio(
    clienteId: string,
    listaItems: { platilloId: number; cantidad: number }[],
    platillosMap: Map<number, Platillo>,
  ) {
    const [ordenExistente] = await this.db
      .select()
      .from(ordenes)
      .where(
        and(
          eq(ordenes.clienteId, clienteId),
          eq(ordenes.tipo, 'domicilio'),
          eq(ordenes.estatus, 'pendiente'),
        ),
      )
      .limit(1);

    let ordenId: string;
    if (ordenExistente) {
      ordenId = ordenExistente.id;
    } else {
      const [nuevaOrden] = await this.db
        .insert(ordenes)
        .values({
          tipo: 'domicilio',
          mesaId: null,
          clienteId,
          estatus: 'pendiente',
          subtotal: '0',
          total: '0',
        })
        .returning();
      ordenId = nuevaOrden.id;
    }

    for (const item of listaItems) {
      const platilloInfo = platillosMap.get(item.platilloId);
      if (!platilloInfo) {
        throw new NotFoundException(
          `El platillo con ID ${item.platilloId} no existe.`,
        );
      }
      const precioUnitario = parseFloat(platilloInfo.precio.toString());

      const [itemExistente] = await this.db
        .select()
        .from(ordenItems)
        .where(
          and(
            eq(ordenItems.ordenId, ordenId),
            eq(ordenItems.platilloId, item.platilloId),
          ),
        )
        .limit(1);

      if (itemExistente) {
        const nuevaCantidad = itemExistente.cantidad + item.cantidad;
        await this.db
          .update(ordenItems)
          .set({
            cantidad: nuevaCantidad,
            subtotal: (nuevaCantidad * precioUnitario).toString(),
          })
          .where(eq(ordenItems.id, itemExistente.id));
      } else {
        await this.db.insert(ordenItems).values({
          ordenId,
          platilloId: item.platilloId,
          cantidad: item.cantidad,
          precioUnitario: precioUnitario.toString(),
          subtotal: (item.cantidad * precioUnitario).toString(),
        });
      }
    }

    const totalActualizado = await this.recalcularTotalOrden(ordenId);

    return {
      success: true,
      message: 'Producto agregado a tu pedido a domicilio.',
      ordenId,
      mesaId: null,
      total: totalActualizado,
    };
  }

  // FIX (nuevo): manda a cocina la orden de mesa que estaba en 'pendiente'.
  // A partir de aquí ya no se pueden quitar productos (ver
  // eliminarItemOrden) y arranca la ventana de 2 minutos para cancelar
  // (esCancelable en el frontend usa tiempoApertura).
  async confirmarOrdenMesa(ordenId: string, requester: OrderRequester) {
    const [orden] = await this.db
      .select()
      .from(ordenes)
      .where(eq(ordenes.id, ordenId))
      .limit(1);

    if (!orden) {
      throw new NotFoundException(`La orden con ID ${ordenId} no existe.`);
    }

    await this.verificarAccesoOrden(orden, requester);

    if (orden.tipo !== 'mesa') {
      throw new BadRequestException(
        'Esta orden no corresponde a un pedido de mesa.',
      );
    }
    if (orden.estatus !== 'pendiente') {
      throw new BadRequestException(
        `Este pedido ya fue confirmado o no está disponible (estatus actual: ${orden.estatus}).`,
      );
    }

    const itemsDeLaOrden = await this.db
      .select()
      .from(ordenItems)
      .where(eq(ordenItems.ordenId, ordenId));

    if (!itemsDeLaOrden.length) {
      throw new BadRequestException(
        'No puedes confirmar un pedido sin productos.',
      );
    }

    // El pedido que levanta el personal ya está confirmado en la mesa; el del cliente espera
    // a que el mesero lo confirme ('por_confirmar') y cocina aún no lo ve.
    const porPersonal = CONFIRMAN_EN_MESA.includes(requester.roleId);
    const ahora = new Date().toISOString();
    await this.db.transaction(async (tx) => {
      await descontarExistencias(tx, ordenId, true, requester.id);
      await tx
        .update(ordenes)
        .set(
          porPersonal
            ? {
                estatus: 'abierta',
                tiempoApertura: ahora,
                confirmadoMeseroEn: ahora,
                confirmadoMeseroPor: requester.id,
              }
            : { estatus: 'por_confirmar', tiempoApertura: ahora },
        )
        .where(and(eq(ordenes.id, ordenId), eq(ordenes.estatus, 'pendiente')));
    });

    return {
      success: true,
      message: porPersonal
        ? 'Tu pedido fue enviado a cocina.'
        : 'Tu pedido quedó enviado: el mesero pasará a confirmarlo y entonces irá a cocina.',
      ordenId,
      estatus: porPersonal ? 'abierta' : 'por_confirmar',
    };
  }

  /** El mesero confirma en la mesa el pedido del cliente: pasa a cocina ('abierta'). */
  async confirmarPorMesero(ordenId: string, requester: OrderRequester) {
    const ahora = new Date().toISOString();
    const [fila] = await this.db
      .update(ordenes)
      .set({
        estatus: 'abierta',
        // Cocina mide la espera desde que el pedido le llega.
        tiempoApertura: ahora,
        confirmadoMeseroEn: ahora,
        confirmadoMeseroPor: requester.id,
        actualizadoEn: ahora,
      })
      .where(
        and(
          eq(ordenes.id, ordenId),
          eq(ordenes.tipo, 'mesa'),
          eq(ordenes.estatus, 'por_confirmar'),
        ),
      )
      .returning({ id: ordenes.id });
    if (!fila) {
      const [orden] = await this.db
        .select({ estatus: ordenes.estatus })
        .from(ordenes)
        .where(eq(ordenes.id, ordenId));
      if (!orden) throw new NotFoundException('La orden no existe.');
      throw new BadRequestException(
        'Este pedido no está esperando confirmación del mesero.',
      );
    }
    return {
      success: true,
      message: 'Pedido confirmado: va a cocina.',
      ordenId,
    };
  }

  /** El cliente confirma que el mesero ya le confirmó el pedido. */
  async confirmarPorCliente(ordenId: string, requester: OrderRequester) {
    const [orden] = await this.db
      .select()
      .from(ordenes)
      .where(eq(ordenes.id, ordenId))
      .limit(1);
    if (!orden) throw new NotFoundException('La orden no existe.');
    await this.verificarAccesoOrden(orden, requester);
    if (orden.tipo !== 'mesa' || !orden.confirmadoMeseroEn) {
      throw new BadRequestException(
        'El mesero todavía no ha confirmado este pedido.',
      );
    }
    const confirmadoClienteEn =
      orden.confirmadoClienteEn ?? new Date().toISOString();
    if (!orden.confirmadoClienteEn)
      await this.db
        .update(ordenes)
        .set({ confirmadoClienteEn })
        .where(eq(ordenes.id, ordenId));
    return { success: true, ordenId, confirmadoClienteEn };
  }

  // FIX (nuevo): quita un producto individual de un pedido, mesa o
  // domicilio, siempre y cuando ese pedido siga en 'pendiente' (carrito).
  // Una vez confirmado/enviado, esta ruta se bloquea a propósito.
  async eliminarItemOrden(itemId: number, requester: OrderRequester) {
    const [item] = await this.db
      .select()
      .from(ordenItems)
      .where(eq(ordenItems.id, itemId))
      .limit(1);

    if (!item) {
      throw new NotFoundException(
        `El producto con ID ${itemId} no existe en ningún pedido.`,
      );
    }

    const [orden] = await this.db
      .select()
      .from(ordenes)
      .where(eq(ordenes.id, item.ordenId))
      .limit(1);

    if (!orden) {
      throw new NotFoundException(
        'El pedido al que pertenece este producto ya no existe.',
      );
    }

    await this.verificarAccesoOrden(orden, requester);

    if (orden.estatus !== 'pendiente') {
      throw new BadRequestException(
        'Este producto ya no se puede quitar porque el pedido ya fue confirmado.',
      );
    }

    await this.db.delete(ordenItems).where(eq(ordenItems.id, itemId));

    const totalActualizado = await this.recalcularTotalOrden(item.ordenId);

    const itemsRestantes = await this.db
      .select()
      .from(ordenItems)
      .where(eq(ordenItems.ordenId, item.ordenId));

    return {
      success: true,
      message: 'Producto eliminado de tu pedido.',
      ordenId: item.ordenId,
      total: totalActualizado,
      itemsRestantes: itemsRestantes.length,
    };
  }

  async findOrdersByUser(mesaNumero: string, requester: OrderRequester) {
    let mesaDbId: number;
    try {
      mesaDbId = await this.resolverMesaId(mesaNumero);
    } catch {
      return [];
    }

    // Un cliente solo ve su carrito en esa mesa; el personal ve todos los
    // pedidos de la mesa (para cobrar o atender).
    const esPersonal = STAFF_ROLES.includes(requester.roleId);
    let clienteId: string | undefined;
    if (!esPersonal) {
      clienteId = await this.buscarClienteId(requester.id);

      // Si el usuario nunca ha hecho un pedido, todavía no tiene fila en
      // "clientes" y por lo tanto no puede tener órdenes.
      if (!clienteId) return [];
    }

    try {
      const condiciones = clienteId
        ? and(eq(ordenes.mesaId, mesaDbId), eq(ordenes.clienteId, clienteId))
        : eq(ordenes.mesaId, mesaDbId);

      const rows = await this.db
        .select({
          id: ordenes.id,
          mesaId: ordenes.mesaId,
          estatus: ordenes.estatus,
          total: ordenes.total,
          tiempoApertura: ordenes.tiempoApertura,
          confirmadoMeseroEn: ordenes.confirmadoMeseroEn,
          confirmadoClienteEn: ordenes.confirmadoClienteEn,
          itemId: ordenItems.id,
          cantidad: ordenItems.cantidad,
          precioUnitario: ordenItems.precioUnitario,
          platilloNombre: platillos.nombre,
          platilloImagen: platillos.imagenUrl,
        })
        .from(ordenes)
        .leftJoin(ordenItems, eq(ordenes.id, ordenItems.ordenId))
        .leftJoin(platillos, eq(ordenItems.platilloId, platillos.id))
        .where(condiciones)
        .orderBy(desc(ordenes.tiempoApertura));

      const groupedOrders: Record<string, OrdenMesaAgrupada> = {};

      for (const row of rows) {
        if (!groupedOrders[row.id]) {
          groupedOrders[row.id] = {
            id: row.id,
            mesaId: mesaNumero,
            estatus: row.estatus,
            total: row.total,
            tiempoApertura: row.tiempoApertura,
            confirmadoMeseroEn: row.confirmadoMeseroEn,
            confirmadoClienteEn: row.confirmadoClienteEn,
            ordenItems: [],
          };
        }

        if (row.itemId) {
          groupedOrders[row.id].ordenItems.push({
            id: row.itemId,
            cantidad: row.cantidad ?? 0,
            precioUnitario: row.precioUnitario ?? '0',
            platillo: {
              nombre: row.platilloNombre,
              imagenUrl: row.platilloImagen,
            },
          });
        }
      }

      return Object.values(groupedOrders);
    } catch (error: unknown) {
      this.logger.error(`findOrdersByUser: ${resumenError(error)}`);
      throw errorSinDetalle(
        error,
        'No se pudieron consultar las comandas de la mesa.',
      );
    }
  }

  async findDeliveryOrdersByUser(usuarioId: number) {
    const [cliente] = await this.db
      .select()
      .from(clientes)
      .where(eq(clientes.userId, usuarioId))
      .limit(1);

    if (!cliente) return [];

    try {
      const rows = await this.db
        .select({
          id: ordenes.id,
          estatus: ordenes.estatus,
          total: ordenes.total,
          tiempoApertura: ordenes.tiempoApertura,
          tipo: ordenes.tipo,
          itemId: ordenItems.id,
          cantidad: ordenItems.cantidad,
          precioUnitario: ordenItems.precioUnitario,
          platilloNombre: platillos.nombre,
          platilloImagen: platillos.imagenUrl,
        })
        .from(ordenes)
        .leftJoin(ordenItems, eq(ordenes.id, ordenItems.ordenId))
        .leftJoin(platillos, eq(ordenItems.platilloId, platillos.id))
        .where(
          and(eq(ordenes.clienteId, cliente.id), eq(ordenes.tipo, 'domicilio')),
        )
        .orderBy(desc(ordenes.tiempoApertura));

      // NOTA: la dirección de entrega se pide hasta el checkout, no aquí.
      const groupedOrders: Record<string, OrdenDomicilioAgrupada> = {};

      for (const row of rows) {
        if (!groupedOrders[row.id]) {
          groupedOrders[row.id] = {
            id: row.id,
            estatus: row.estatus,
            total: row.total,
            creadoEn: row.tiempoApertura,
            items: [],
          };
        }

        if (row.itemId) {
          groupedOrders[row.id].items.push({
            id: row.itemId,
            cantidad: row.cantidad ?? 0,
            precio: row.precioUnitario ?? '0',
            nombre: row.platilloNombre,
          });
        }
      }

      return Object.values(groupedOrders);
    } catch (error: unknown) {
      this.logger.error(`findDeliveryOrdersByUser: ${resumenError(error)}`);
      throw errorSinDetalle(
        error,
        'No se pudieron consultar los pedidos a domicilio.',
      );
    }
  }

  async cancelarOrden(
    ordenId: string,
    requester: OrderRequester,
    motivo: string,
  ) {
    const [orden] = await this.db
      .select()
      .from(ordenes)
      .where(eq(ordenes.id, ordenId))
      .limit(1);

    if (!orden) {
      throw new NotFoundException(`La orden con ID ${ordenId} no existe.`);
    }

    await this.verificarAccesoOrden(orden, requester);

    if (orden.estatus !== 'abierta' && orden.estatus !== 'por_confirmar') {
      throw new BadRequestException(
        `No se puede cancelar una comanda en estado: ${orden.estatus}.`,
      );
    }

    // Mientras el mesero no lo confirma, cocina no lo ha visto: se cancela sin límite de tiempo.
    if (orden.estatus === 'abierta' && !orden.tiempoApertura) {
      throw new BadRequestException(
        'No se pudo determinar el tiempo de apertura de la comanda.',
      );
    }

    const tiempoApertura = new Date(orden.tiempoApertura ?? Date.now());
    const ahora = new Date();
    const diferenciaMs = ahora.getTime() - tiempoApertura.getTime();

    if (orden.estatus === 'abierta' && diferenciaMs > 2 * 60 * 1000) {
      throw new BadRequestException(
        'El tiempo límite de 2 minutos para revocar el pedido ha expirado.',
      );
    }

    await this.db.transaction(async (tx) => {
      await devolverExistencias(tx, ordenId, requester.id);
      await tx
        .update(ordenes)
        .set({
          estatus: 'cancelada',
          motivoCancelacion: motivo,
          canceladoPor: requester.id,
          canceladoEn: new Date().toISOString(),
        })
        .where(eq(ordenes.id, ordenId));
    });

    return {
      success: true,
      message: 'Tu comanda ha sido cancelada con éxito.',
    };
  }
  // NUEVO: Obtener órdenes recientes para administración
  // Dentro de la clase OrdersService
  /**
   * `incluirPorConfirmar`: también los pedidos de mesa que esperan al mesero (paneles web de sala
   * y admin). Sin él (cocina y la app móvil) no salen: cocina no los prepara todavía.
   */
  async getRecentOrdersForAdmin(
    incluirPorConfirmar = false,
  ): Promise<OrdenReciente[]> {
    const mesero = alias(users, 'mesero');
    const confirmo = alias(users, 'confirmo');
    try {
      // «Hoy» en la hora del restaurante, no la del servidor (Render corre en UTC: con la
      // medianoche UTC, a las 18:00 de México desaparecían los pedidos abiertos antes).
      const [config] = await this.db
        .select({ zona: restaurante.zonaHoraria })
        .from(restaurante)
        .limit(1);
      const zona = config?.zona || 'America/Mexico_City';
      const { inicio, fin } = diaLocal(new Date(), zona);
      const inicioDia = inicio.toISOString();
      const finDia = fin.toISOString();

      // El límite va sobre pedidos, no sobre filas de platillos (antes, 50 filas = pocas cuentas).
      const activos = await this.db
        .select({ id: ordenes.id })
        .from(ordenes)
        .where(
          and(
            // Activos = siguen en el restaurante: sin cancelados, completados ni pagados.
            // "entregada" se queda porque falta cobrarla.
            sql`${ordenes.estatus} NOT IN ('cancelada', 'completada', 'pagada')`,
            incluirPorConfirmar
              ? undefined
              : sql`${ordenes.estatus} <> 'por_confirmar'`,
            sql`${ordenes.tiempoApertura} >= ${inicioDia}`,
            sql`${ordenes.tiempoApertura} < ${finDia}`,
          ),
        )
        .orderBy(desc(ordenes.tiempoApertura))
        .limit(100);
      if (activos.length === 0) return [];

      const rows = await this.db
        .select({
          id: ordenes.id,
          customer:
            sql<string>`CONCAT(${users.name}, ' ', ${users.lastname})`.as(
              'customer',
            ),
          time: ordenes.tiempoApertura,
          waiter: sql<
            string | null
          >`CONCAT(${mesero.name}, ' ', ${mesero.lastname})`.as('waiter'),
          guests: ordenes.numComensales,
          item: platillos.nombre,
          cantidad: ordenItems.cantidad,
          notas: ordenItems.notas,
          notasCocina: ordenes.notasCocina,
          table: mesas.numero,
          tipo: ordenes.tipo,
          status: ordenes.estatus,
          total: ordenes.total,
          pagado: sql<string>`(select coalesce(sum(${pagos.monto}), 0) from ${pagos} where ${pagos.ordenId} = ${ordenes.id} and ${pagos.estatus} = 'completado')`,
          confirmadoPor: sql<
            string | null
          >`CONCAT(${confirmo.name}, ' ', ${confirmo.lastname})`.as(
            'confirmado_por',
          ),
          confirmadoMeseroEn: ordenes.confirmadoMeseroEn,
          confirmadoClienteEn: ordenes.confirmadoClienteEn,
        })
        .from(ordenes)
        .leftJoin(clientes, eq(ordenes.clienteId, clientes.id))
        .leftJoin(users, eq(clientes.userId, users.id))
        .leftJoin(mesero, eq(ordenes.atendidoPor, mesero.id))
        .leftJoin(confirmo, eq(ordenes.confirmadoMeseroPor, confirmo.id))
        .leftJoin(mesas, eq(ordenes.mesaId, mesas.id))
        .leftJoin(ordenItems, eq(ordenes.id, ordenItems.ordenId))
        .leftJoin(platillos, eq(ordenItems.platilloId, platillos.id))
        .where(
          inArray(
            ordenes.id,
            activos.map((a) => a.id),
          ),
        )
        .orderBy(desc(ordenes.tiempoApertura));

      // Agrupar para no repetir órdenes por cada item
      const orderMap = new Map<string, OrdenReciente>();
      for (const row of rows) {
        if (!orderMap.has(row.id)) {
          orderMap.set(row.id, {
            id: row.id,
            customer: row.customer || 'Sin cliente',
            waiter: row.waiter?.trim() || null,
            guests: row.guests ?? 1,
            time: row.time
              ? new Date(row.time).toLocaleTimeString('es-MX', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: zona,
                })
              : '—',
            item: row.item || '—',
            table: row.table
              ? `Mesa ${row.table}`
              : row.tipo === 'domicilio'
                ? 'Domicilio'
                : 'N/A',
            status: row.status,
            total: Number(row.total ?? 0),
            pagado: Number(row.pagado ?? 0),
            openedAt: row.time ? new Date(row.time).toISOString() : null,
            items: [],
            notasCocina: row.notasCocina ?? null,
            tipo: row.tipo,
            confirmadoPor: row.confirmadoPor?.trim() || null,
            confirmadoMeseroEn: row.confirmadoMeseroEn ?? null,
            confirmadoClienteEn: row.confirmadoClienteEn ?? null,
          });
        }
        if (row.item) {
          orderMap.get(row.id)!.items.push({
            nombre: row.item,
            cantidad: row.cantidad ?? 1,
            notas: row.notas ?? null,
          });
        }
      }

      return Array.from(orderMap.values());
    } catch (error: unknown) {
      this.logger.error(`órdenes recientes: ${resumenError(error)}`);
      throw new BadRequestException(
        'Error al cargar las órdenes para administración.',
      );
    }
  }
}
