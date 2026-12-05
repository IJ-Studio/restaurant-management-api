import { resumenError } from '../common/database/pg-errors';
import {
  Injectable,
  Optional,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Inject,
  Logger,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import { archivarYBorrar } from '../registros-eliminados/archivar';
import {
  clientes,
  direccionesCliente,
  metodosPago,
  metodosPagoGuardados,
  perfilesFacturacion,
  ordenes,
  ordenItems,
  pagos,
  facturas,
  reembolsos,
} from '../database/schema/public.schema';
import {
  descontarExistencias,
  verificarExistencias,
} from '../orders/existencias';
import { stripeEvents } from '../database/schema/stripe-events.schema';
import { solicitudesFactura } from '../database/schema/solicitudes-factura.schema';
import { eq, and, sql } from 'drizzle-orm';
import Stripe from 'stripe';
import Facturapi, { InvoiceStatus, type Invoice } from 'facturapi';
import { ROLES } from '../common/constants/roles';
import { ReglasService } from '../reglas/reglas.service';
import { ESTATUS_COBRABLES } from '../orders/order-workflow.service';
import {
  CrearDireccionDto,
  GuardarMetodoPagoDto,
  CrearIntentoPagoDto,
  CrearFacturaDto,
  GuardarPerfilFacturacionDto,
  ReembolsarPagoDto,
} from './dto/pagos.dto';

/** Rechazo de la tarjeta en palabras del cajero o del cliente (sin el detalle de Stripe). */
export function mensajeRechazo(codigo?: string): string {
  switch (codigo) {
    case 'insufficient_funds':
      return 'La tarjeta no tiene fondos suficientes.';
    case 'expired_card':
      return 'La tarjeta está vencida.';
    case 'incorrect_cvc':
      return 'El código de seguridad de la tarjeta es incorrecto.';
    case 'authentication_required':
      return 'El banco pide autenticar la tarjeta: cobra con la tarjeta presente.';
    default:
      return 'El banco rechazó la tarjeta. Prueba con otra o cobra en caja.';
  }
}

/**
 * Clave de forma de pago del SAT para un método de `metodos_pago`. Stripe y las billeteras
 * digitales cobran como intermediarios (31); sin pagos registrados, «por definir» (99).
 */
export function formaDePagoSat(nombre: string, tipo: string): string {
  const texto = `${nombre} ${tipo}`.toLowerCase();
  if (/stripe|en l[ií]nea|online|mercado/.test(texto)) return '31';
  if (/efectivo/.test(texto)) return '01';
  if (/d[eé]bito/.test(texto)) return '28';
  if (/tarjeta|cr[eé]dito/.test(texto)) return '04';
  if (/transferencia/.test(texto)) return '03';
  return '99';
}

/**
 * El SDK de Facturapi (v6) entrega el archivo como stream de Node, o como Blob si no puede; nunca
 * como bytes, así que `Buffer.from` fallaba con ERR_INVALID_ARG_TYPE.
 */
export async function aBuffer(archivo: unknown): Promise<Buffer> {
  if (Buffer.isBuffer(archivo)) return archivo;
  if (archivo instanceof Uint8Array) return Buffer.from(archivo);
  if (archivo instanceof ArrayBuffer) return Buffer.from(archivo);
  if (archivo instanceof Blob) return Buffer.from(await archivo.arrayBuffer());
  if (
    archivo &&
    typeof (archivo as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      'function'
  ) {
    const partes: Buffer[] = [];
    for await (const parte of archivo as AsyncIterable<Uint8Array | string>)
      partes.push(
        typeof parte === 'string' ? Buffer.from(parte) : Buffer.from(parte),
      );
    return Buffer.concat(partes);
  }
  throw new Error('Facturapi devolvió el archivo en un formato desconocido.');
}

@Injectable()
export class PagosService {
  private stripe: Stripe;
  private facturapi: Facturapi;
  private readonly logger = new Logger(PagosService.name);
  private readonly webhookSecret: string;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // Opcional para las pruebas que construyen el servicio a mano; Nest siempre lo inyecta.
    @Optional() private readonly reglas?: ReglasService,
  ) {
    // Inicialización de Stripe
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) {
      throw new Error(
        'STRIPE_SECRET_KEY no está definida en las variables de entorno.',
      );
    }
    this.stripe = new Stripe(stripeKey);

    // Inicialización de Facturapi
    const facturapiKey = process.env.FACTURAPI_TEST_KEY;
    if (!facturapiKey) {
      throw new Error(
        'FACTURAPI_TEST_KEY no está definida en las variables de entorno.',
      );
    }
    this.facturapi = new Facturapi(facturapiKey);

    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      throw new Error(
        'STRIPE_WEBHOOK_SECRET no está definida en las variables de entorno.',
      );
    }
    this.webhookSecret = webhookSecret;
  }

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

  // ══════════════════════════════════════════════════════════════
  // DIRECCIONES DE ENVÍO
  // ══════════════════════════════════════════════════════════════

  async crearDireccion(dto: CrearDireccionDto, usuarioId: number) {
    const clienteId = await this.resolverClienteId(usuarioId);

    if (dto.esPrincipal) {
      await this.db
        .update(direccionesCliente)
        .set({ esPrincipal: false })
        .where(eq(direccionesCliente.clienteId, clienteId));
    }

    const [nuevaDireccion] = await this.db
      .insert(direccionesCliente)
      .values({
        clienteId,
        alias: dto.alias || 'Casa',
        linea1: dto.linea1,
        linea2: dto.linea2,
        colonia: dto.colonia,
        referencias: dto.referencias,
        codigoPostal: dto.codigoPostal,
        ciudad: dto.ciudad,
        estado: dto.estado,
        esPrincipal: dto.esPrincipal ?? false,
      })
      .returning();

    return nuevaDireccion;
  }

  async listarDirecciones(usuarioId: number) {
    const [cliente] = await this.db
      .select()
      .from(clientes)
      .where(eq(clientes.userId, usuarioId))
      .limit(1);

    if (!cliente) return [];

    return await this.db
      .select()
      .from(direccionesCliente)
      .where(eq(direccionesCliente.clienteId, cliente.id));
  }

  async actualizarDireccion(
    id: number,
    usuarioId: number,
    dto: Partial<CrearDireccionDto>,
  ) {
    const clienteId = await this.resolverClienteId(usuarioId);

    const [direccion] = await this.db
      .select()
      .from(direccionesCliente)
      .where(
        and(
          eq(direccionesCliente.id, id),
          eq(direccionesCliente.clienteId, clienteId),
        ),
      )
      .limit(1);

    if (!direccion) {
      throw new NotFoundException('Esa dirección no existe o no te pertenece.');
    }

    if (dto.esPrincipal) {
      await this.db
        .update(direccionesCliente)
        .set({ esPrincipal: false })
        .where(eq(direccionesCliente.clienteId, clienteId));
    }

    const [actualizada] = await this.db
      .update(direccionesCliente)
      .set({
        alias: dto.alias ?? direccion.alias,
        linea1: dto.linea1 ?? direccion.linea1,
        linea2: dto.linea2 ?? direccion.linea2,
        colonia: dto.colonia ?? direccion.colonia,
        referencias: dto.referencias ?? direccion.referencias,
        codigoPostal: dto.codigoPostal ?? direccion.codigoPostal,
        ciudad: dto.ciudad ?? direccion.ciudad,
        estado: dto.estado ?? direccion.estado,
        esPrincipal: dto.esPrincipal ?? direccion.esPrincipal,
      })
      .where(eq(direccionesCliente.id, id))
      .returning();

    return actualizada;
  }

  async eliminarDireccion(id: number, usuarioId: number) {
    const clienteId = await this.resolverClienteId(usuarioId);

    const [direccion] = await this.db
      .select()
      .from(direccionesCliente)
      .where(
        and(
          eq(direccionesCliente.id, id),
          eq(direccionesCliente.clienteId, clienteId),
        ),
      )
      .limit(1);

    if (!direccion) {
      throw new NotFoundException('Esa dirección no existe o no te pertenece.');
    }

    await archivarYBorrar(this.db, 'direcciones_cliente', id, {
      motivo: 'BAJA POR EL CLIENTE',
      autorId: usuarioId,
    });
    return { success: true, message: 'Dirección eliminada.' };
  }

  // ══════════════════════════════════════════════════════════════
  // MÉTODOS DE PAGO GUARDADOS (TOKENIZACIÓN CON STRIPE)
  //
  // Principio de seguridad: aquí NUNCA llega ni se guarda un número de
  // tarjeta ni un CVC. El frontend los captura directo con Stripe.js y
  // solo nos manda el "paymentMethodId" (un token) que Stripe genera.
  // ══════════════════════════════════════════════════════════════

  // Regresa el Customer de Stripe ligado a este cliente.
  //
  // IMPORTANTE: la fuente de verdad es la columna `clientes.stripeCustomerId`,
  // NO los métodos de pago guardados. Antes, esta función buscaba el
  // Customer en `metodosPagoGuardados`, lo cual es incorrecto: como se
  // llama tanto en crearSetupIntent() como en guardarMetodoPago() para el
  // mismo flujo de "guardar tarjeta nueva", y la fila de metodosPagoGuardados
  // no existe todavía en el primer paso, terminaba creando DOS Customers de
  // Stripe distintos para la misma operación — el PaymentMethod quedaba
  // adjunto al primer Customer, pero la DB guardaba el segundo. Ese es el
  // origen exacto del error "PaymentMethod ... does not belong to the
  // Customer you supplied".
  //
  // Requiere agregar la columna `stripeCustomerId: text('stripe_customer_id')`
  // (nullable) a la tabla `clientes` en tu schema de Drizzle + su migración.
  private async resolverStripeCustomerId(
    clienteId: string,
    usuarioId: number,
  ): Promise<string> {
    const [cliente] = await this.db
      .select()
      .from(clientes)
      .where(eq(clientes.id, clienteId))
      .limit(1);

    if (cliente?.stripeCustomerId) return cliente.stripeCustomerId;

    const customer = await this.stripe.customers.create({
      metadata: { clienteId, usuarioId: String(usuarioId) },
    });

    // Se persiste inmediatamente para que cualquier llamada posterior
    // (en el mismo flujo o en otro distinto) reutilice este mismo Customer.
    await this.db
      .update(clientes)
      .set({ stripeCustomerId: customer.id })
      .where(eq(clientes.id, clienteId));

    return customer.id;
  }

  // Repara clientes existentes que ya quedaron con datos inconsistentes por
  // el bug anterior: si un método de pago guardado tiene un stripeCustomerId
  // distinto al que ahora vive en `clientes`, ese método ya no sirve para
  // cobrar (el PaymentMethod sigue adjunto al Customer viejo). Bórralo desde
  // el endpoint de eliminar y pide al usuario que vuelva a guardar su tarjeta.
  // No hay forma automática de "reasignar" un PaymentMethod a otro Customer.

  // Paso 1 del flujo de "guardar tarjeta": el frontend pide este Setup
  // Intent, lo usa con stripe.confirmCardSetup(), y de ahí obtiene el
  // paymentMethodId que luego manda a guardarMetodoPago().
  async crearSetupIntent(usuarioId: number) {
    const clienteId = await this.resolverClienteId(usuarioId);
    const stripeCustomerId = await this.resolverStripeCustomerId(
      clienteId,
      usuarioId,
    );

    const setupIntent = await this.stripe.setupIntents.create({
      customer: stripeCustomerId,
      payment_method_types: ['card'],
    });

    return {
      clientSecret: setupIntent.client_secret,
    };
  }

  async guardarMetodoPago(dto: GuardarMetodoPagoDto, usuarioId: number) {
    const clienteId = await this.resolverClienteId(usuarioId);
    const stripeCustomerId = await this.resolverStripeCustomerId(
      clienteId,
      usuarioId,
    );

    // Trae la metadata (marca, últimos 4, expiración) directo de Stripe.
    // El número completo y el CVC ya no existen en ningún lado en este
    // punto — Stripe los descarta después de la tokenización.
    const paymentMethod = await this.stripe.paymentMethods.retrieve(
      dto.paymentMethodId,
    );

    if (!paymentMethod.card) {
      throw new BadRequestException(
        'El método de pago recibido no es una tarjeta válida.',
      );
    }

    if (dto.esPrincipal) {
      await this.db
        .update(metodosPagoGuardados)
        .set({ esPrincipal: false })
        .where(eq(metodosPagoGuardados.clienteId, clienteId));
    }

    const [guardado] = await this.db
      .insert(metodosPagoGuardados)
      .values({
        clienteId,
        pasarela: 'stripe',
        stripeCustomerId,
        stripePaymentMethodId: dto.paymentMethodId,
        marca: paymentMethod.card.brand,
        ultimos4: paymentMethod.card.last4,
        mesExpiracion: paymentMethod.card.exp_month,
        anioExpiracion: paymentMethod.card.exp_year,
        esPrincipal: dto.esPrincipal ?? false,
      })
      .returning();

    return this.formatearMetodoPago(guardado);
  }

  async listarMetodosPago(usuarioId: number) {
    const [cliente] = await this.db
      .select()
      .from(clientes)
      .where(eq(clientes.userId, usuarioId))
      .limit(1);

    if (!cliente) return [];

    const metodos = await this.db
      .select()
      .from(metodosPagoGuardados)
      .where(eq(metodosPagoGuardados.clienteId, cliente.id));

    return metodos.map((m) => this.formatearMetodoPago(m));
  }

  // Nunca se regresa stripePaymentMethodId ni stripeCustomerId al
  // frontend — no aportan nada a la UI y son referencias internas.
  private formatearMetodoPago(m: typeof metodosPagoGuardados.$inferSelect) {
    return {
      id: m.id,
      marca: m.marca,
      ultimos4: m.ultimos4,
      mesExpiracion: m.mesExpiracion,
      anioExpiracion: m.anioExpiracion,
      esPrincipal: m.esPrincipal,
    };
  }

  // Solo se puede cambiar cuál es la principal: Stripe nunca regresa el
  // número completo ni la fecha real editable de una tarjeta ya tokenizada,
  // así que "editar" el número/vencimiento no es técnicamente posible.
  // Para eso el flujo correcto es: guardar la tarjeta nueva + eliminar la vieja.
  async marcarMetodoPagoPrincipal(id: string, usuarioId: number) {
    const clienteId = await this.resolverClienteId(usuarioId);

    const [metodo] = await this.db
      .select()
      .from(metodosPagoGuardados)
      .where(
        and(
          eq(metodosPagoGuardados.id, id),
          eq(metodosPagoGuardados.clienteId, clienteId),
        ),
      )
      .limit(1);

    if (!metodo) {
      throw new NotFoundException(
        'Ese método de pago no existe o no te pertenece.',
      );
    }

    await this.db
      .update(metodosPagoGuardados)
      .set({ esPrincipal: false })
      .where(eq(metodosPagoGuardados.clienteId, clienteId));

    const [actualizado] = await this.db
      .update(metodosPagoGuardados)
      .set({ esPrincipal: true })
      .where(eq(metodosPagoGuardados.id, id))
      .returning();

    return this.formatearMetodoPago(actualizado);
  }

  async eliminarMetodoPago(id: string, usuarioId: number) {
    const clienteId = await this.resolverClienteId(usuarioId);

    const [metodo] = await this.db
      .select()
      .from(metodosPagoGuardados)
      .where(
        and(
          eq(metodosPagoGuardados.id, id),
          eq(metodosPagoGuardados.clienteId, clienteId),
        ),
      )
      .limit(1);

    if (!metodo) {
      throw new NotFoundException(
        'Ese método de pago no existe o no te pertenece.',
      );
    }

    // Best-effort: si falla en Stripe (ya estaba desvinculada, etc.) no
    // bloqueamos el borrado en nuestra BD.
    await this.stripe.paymentMethods
      .detach(metodo.stripePaymentMethodId)
      .catch(() => null);
    await archivarYBorrar(this.db, 'metodos_pago_guardados', id, {
      motivo: 'BAJA POR EL CLIENTE',
      autorId: usuarioId,
    });

    return { success: true, message: 'Método de pago eliminado.' };
  }

  // ══════════════════════════════════════════════════════════════
  // PROCESAR EL PAGO DE UNA ORDEN
  // ══════════════════════════════════════════════════════════════

  async crearIntentoPago(
    dto: CrearIntentoPagoDto,
    usuarioId: number,
    roleId: number,
  ) {
    const [orden] = await this.db
      .select()
      .from(ordenes)
      .where(eq(ordenes.id, dto.ordenId))
      .limit(1);

    if (!orden) {
      throw new NotFoundException('La orden no existe.');
    }

    // El cajero/admin cobra pedidos de cualquier cliente, ya abiertos en mesa
    // (HU-05). El cliente solo paga sus propias órdenes pendientes.
    const esPersonal = roleId === ROLES.ADMIN || roleId === ROLES.CAJERO;
    let clienteId: string | undefined = orden.clienteId ?? undefined;

    if (esPersonal) {
      // Caja cobra con tarjeta en cualquier momento en que cobraría en caja (también ya entregada).
      if (!['pendiente', ...ESTATUS_COBRABLES].includes(orden.estatus ?? '')) {
        throw new BadRequestException(
          `Esta orden ya no admite pago (estatus actual: ${orden.estatus}).`,
        );
      }
      // La intención cobra el total de la orden: con pagos parciales en caja cobraría de más.
      const previos = await this.db
        .select({ id: pagos.id })
        .from(pagos)
        .where(
          and(eq(pagos.ordenId, orden.id), eq(pagos.estatus, 'completado')),
        );
      if (previos.length > 0) {
        throw new BadRequestException(
          'Este pedido ya tiene pagos en caja: cobra lo que falta en caja.',
        );
      }
    } else {
      clienteId = await this.resolverClienteId(usuarioId);

      if (orden.clienteId !== clienteId) {
        throw new BadRequestException('Esta orden no te pertenece.');
      }
      if (orden.estatus !== 'pendiente') {
        throw new BadRequestException(
          `Esta orden ya no admite pago (estatus actual: ${orden.estatus}).`,
        );
      }
      // Un pedido a domicilio del cliente se acepta solo con cocina abierta (Fase 3).
      await this.reglas?.validarCocinaAbierta();
      // Las cajitas (platillos ligados al inventario) tienen que alcanzar antes de cobrar.
      await verificarExistencias(
        this.db,
        await this.db
          .select({
            platilloId: ordenItems.platilloId,
            cantidad: ordenItems.cantidad,
          })
          .from(ordenItems)
          .where(eq(ordenItems.ordenId, orden.id)),
      );
    }

    // Validación para evitar null en el total
    if (orden.total === null) {
      throw new BadRequestException('El total de la orden no puede ser nulo.');
    }

    if (dto.direccionId) {
      // La dirección de envío tiene que ser del cliente de la orden (antes se aceptaba cualquiera).
      const [direccion] = clienteId
        ? await this.db
            .select({ id: direccionesCliente.id })
            .from(direccionesCliente)
            .where(
              and(
                eq(direccionesCliente.id, dto.direccionId),
                eq(direccionesCliente.clienteId, clienteId),
              ),
            )
            .limit(1)
        : [];
      if (!direccion) {
        throw new BadRequestException(
          'Esa dirección no existe o no pertenece al cliente de la orden.',
        );
      }
      await this.db
        .update(ordenes)
        .set({ direccionEnvioId: dto.direccionId })
        .where(eq(ordenes.id, dto.ordenId));
    }

    // El monto SIEMPRE se calcula del total ya guardado en la orden, en
    // el backend. Nunca se confía en un monto mandado desde el frontend.
    const montoEnCentavos = Math.round(parseFloat(orden.total) * 100);
    if (montoEnCentavos <= 0) {
      throw new BadRequestException(
        'El total de la orden debe ser mayor a cero.',
      );
    }

    let paymentMethodId = dto.paymentMethodId;
    let stripeCustomerId: string | undefined;

    if (dto.metodoPagoGuardadoId) {
      if (!clienteId) {
        throw new BadRequestException(
          'La orden no tiene un cliente asociado para usar un método guardado.',
        );
      }

      const [guardado] = await this.db
        .select()
        .from(metodosPagoGuardados)
        .where(
          and(
            eq(metodosPagoGuardados.id, dto.metodoPagoGuardadoId),
            eq(metodosPagoGuardados.clienteId, clienteId),
          ),
        )
        .limit(1);

      if (!guardado) {
        throw new NotFoundException(
          'Ese método de pago guardado no existe o no te pertenece.',
        );
      }

      paymentMethodId = guardado.stripePaymentMethodId;
      stripeCustomerId = guardado.stripeCustomerId;
    }

    // FIX: la key ya NO depende solo del ordenId. Antes, un primer intento
    // fallido (o cualquier reintento con datos distintos — otra tarjeta,
    // otro customer, otro monto) chocaba con Stripe porque reusaba la
    // misma key con parámetros diferentes ("Keys for idempotent requests
    // can only be used with the same parameters..."). Ahora la key
    // incluye también el método de pago, el customer y el monto usados:
    //  - un doble clic accidental con los MISMOS datos sigue protegido
    //    (Stripe regresa la respuesta cacheada, no cobra dos veces).
    //  - cambiar de tarjeta o reintentar tras corregir algo genera una
    //    key nueva, y Stripe la trata como una petición legítima distinta.
    const idempotencyKey = `orden-${dto.ordenId}-${paymentMethodId ?? 'auto'}-${stripeCustomerId ?? 'sin-customer'}-${montoEnCentavos}`;

    const metadata: Record<string, string> = { ordenId: dto.ordenId };
    if (clienteId) metadata.clienteId = clienteId;

    let paymentIntent: Stripe.PaymentIntent;
    try {
      paymentIntent = await this.stripe.paymentIntents.create(
        {
          amount: montoEnCentavos,
          currency: 'mxn',
          customer: stripeCustomerId,
          payment_method: paymentMethodId,
          confirm: !!paymentMethodId,
          // Con la tarjeta ya elegida se confirma aquí, sin página a la que regresar: Stripe
          // exige entonces descartar los métodos con redirección.
          automatic_payment_methods: paymentMethodId
            ? { enabled: true, allow_redirects: 'never' }
            : { enabled: true },
          off_session: !!stripeCustomerId,
          metadata,
        },
        { idempotencyKey },
      );
    } catch (error: unknown) {
      if (error instanceof Stripe.errors.StripeCardError) {
        throw new HttpException(
          { message: mensajeRechazo(error.decline_code ?? error.code) },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
      throw error;
    }

    return {
      clientSecret: paymentIntent.client_secret,
      status: paymentIntent.status,
    };
  }

  // Se ejecuta SOLO desde el webhook, cuando Stripe confirma el pago de
  // forma asíncrona. Nunca se llama directo desde una request del cliente.
  private async marcarOrdenComoPagada(paymentIntent: Stripe.PaymentIntent) {
    const ordenId = paymentIntent.metadata?.ordenId;
    if (!ordenId) return;

    const [metodoStripe] = await this.db
      .select()
      .from(metodosPago)
      .where(eq(metodosPago.nombre, 'Tarjeta en línea (Stripe)'))
      .limit(1);

    if (!metodoStripe) {
      this.logger.error(
        'Falta la fila "Tarjeta en línea (Stripe)" en metodos_pago. Créala antes de recibir pagos (ver Fase 0 del plan).',
      );
      return;
    }

    // La fila del pedido queda bloqueada: un cobro en caja o un segundo intento de pago que
    // lleguen a la vez esperan, y solo uno de los dos registra el pago.
    const resultado = await this.db.transaction(async (tx) => {
      const [orden] = await tx
        .select()
        .from(ordenes)
        .where(eq(ordenes.id, ordenId))
        .for('update');
      if (!orden) return 'sin-orden' as const;

      const previos = await tx
        .select({ intento: pagos.idTransaccionPasarela })
        .from(pagos)
        .where(
          and(eq(pagos.ordenId, ordenId), eq(pagos.estatus, 'completado')),
        );
      if (previos.some((p) => p.intento === paymentIntent.id)) {
        return 'ya-registrado' as const;
      }
      if (orden.estatus === 'pagada' || previos.length > 0) {
        return 'cobro-doble' as const;
      }

      const ahora = new Date().toISOString();
      const cubre =
        paymentIntent.amount >= Math.round(Number(orden.total ?? 0) * 100);
      await tx.insert(pagos).values({
        ordenId,
        metodoPagoId: metodoStripe.id,
        monto: (paymentIntent.amount / 100).toFixed(2),
        pasarela: 'stripe',
        idTransaccionPasarela: paymentIntent.id,
        estatus: 'completado',
      });
      await tx
        .update(ordenes)
        .set(
          cubre
            ? { estatus: 'pagada', tiempoCierre: ahora, actualizadoEn: ahora }
            : { actualizadoEn: ahora },
        )
        .where(eq(ordenes.id, ordenId));
      // Ya cobrado: se descuenta aunque no alcance (se verificó al crear el cobro).
      if (cubre) await descontarExistencias(tx, ordenId, false);
      return 'registrado' as const;
    });

    if (resultado === 'sin-orden') {
      this.logger.warn(
        `Webhook de Stripe para una orden inexistente: ${ordenId}`,
      );
    } else if (resultado === 'cobro-doble') {
      // El pedido ya estaba cobrado (en caja o con otro intento): se devuelve este cobro.
      this.logger.warn(
        `Cobro doble del pedido ${ordenId} con ${paymentIntent.id}: se reembolsa.`,
      );
      await this.stripe.refunds.create(
        { payment_intent: paymentIntent.id, reason: 'duplicate' },
        { idempotencyKey: `cobro-doble-${paymentIntent.id}` },
      );
    }
  }

  async manejarWebhookStripe(rawBody: Buffer, signature: string) {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(
        rawBody,
        signature,
        this.webhookSecret,
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Firma de webhook inválida: ${
          error instanceof Error ? error.message : 'error desconocido'
        }`,
      );
      throw new BadRequestException('Firma de webhook inválida.');
    }

    // Idempotencia por event.id: el UNIQUE de stripe_events evita reprocesar
    // un reenvío (o dos entregas simultáneas) del mismo evento.
    const [insertado] = await this.db
      .insert(stripeEvents)
      .values({ eventId: event.id, type: event.type })
      .onConflictDoNothing({ target: stripeEvents.eventId })
      .returning({ eventId: stripeEvents.eventId });

    if (!insertado) {
      return { received: true, duplicate: true };
    }

    try {
      if (event.type === 'payment_intent.succeeded') {
        await this.marcarOrdenComoPagada(event.data.object);
      } else if (event.type === 'payment_intent.payment_failed') {
        this.logger.warn(`Pago fallido en Stripe: ${event.data.object.id}`);
      }
    } catch (error) {
      // Si falla el procesamiento, se libera el evento para que Stripe reintente.
      await this.db
        .delete(stripeEvents)
        .where(eq(stripeEvents.eventId, event.id));
      throw error;
    }

    return { received: true };
  }

  /**
   * Reembolso o reversa de un pago (solo administración). Un cobro de Stripe se devuelve en
   * Stripe; uno de caja solo se registra (el dinero se devuelve en mostrador o en la terminal).
   * El pago deja de contar en lo pagado y en el corte; si la orden tiene una factura vigente,
   * primero hay que cancelarla.
   */
  async reembolsarPago(
    pagoId: number,
    dto: ReembolsarPagoDto,
    adminId: number,
  ) {
    return await this.db.transaction(async (tx) => {
      const [pago] = await tx
        .select()
        .from(pagos)
        .where(eq(pagos.id, pagoId))
        .for('update');
      if (!pago) throw new NotFoundException('El pago no existe.');
      if (pago.estatus !== 'completado') {
        throw new ConflictException('Este pago ya se reembolsó.');
      }
      const vigentes = await tx
        .select({ id: facturas.id })
        .from(facturas)
        .where(
          and(
            eq(facturas.ordenId, pago.ordenId),
            eq(facturas.estatus, 'vigente'),
          ),
        );
      if (vigentes.length > 0) {
        throw new ConflictException(
          'La orden tiene una factura vigente: cancélala primero (motivo 03).',
        );
      }

      const montoCents =
        Math.round(Number(pago.monto) * 100) +
        Math.round(Number(pago.propina ?? 0) * 100);
      let referencia: string | null = null;
      if (pago.pasarela === 'stripe' && pago.idTransaccionPasarela) {
        // Misma llave en un reintento: Stripe devuelve el mismo reembolso, no otro.
        const reembolso = await this.stripe.refunds.create(
          { payment_intent: pago.idTransaccionPasarela, amount: montoCents },
          { idempotencyKey: `reembolso-pago-${pagoId}` },
        );
        referencia = reembolso.id;
      }

      await tx
        .update(pagos)
        .set({ estatus: 'reembolsado' })
        .where(eq(pagos.id, pagoId));
      await tx.insert(reembolsos).values({
        pagoId,
        monto: (montoCents / 100).toFixed(2),
        motivo: dto.motivo,
        aprobadoPor: adminId,
        metodoDevolucion: referencia ? 'stripe' : 'caja',
        referencia,
      });

      const [orden] = await tx
        .select({ estatus: ordenes.estatus, propina: ordenes.propina })
        .from(ordenes)
        .where(eq(ordenes.id, pago.ordenId))
        .for('update');
      const ahora = new Date().toISOString();
      const propina = (
        Math.max(
          0,
          Math.round(Number(orden?.propina ?? 0) * 100) -
            Math.round(Number(pago.propina ?? 0) * 100),
        ) / 100
      ).toFixed(2);
      let estatus = orden?.estatus ?? null;
      if (dto.cancelarPedido) estatus = 'cancelada';
      else if (estatus === 'pagada') estatus = 'entregada';
      await tx
        .update(ordenes)
        .set({
          estatus: estatus ?? undefined,
          propina,
          actualizadoEn: ahora,
          ...(estatus === 'pagada' ? {} : { tiempoCierre: null }),
          ...(dto.cancelarPedido ? { motivoCancelacion: dto.motivo } : {}),
        })
        .where(eq(ordenes.id, pago.ordenId));

      return {
        pagoId,
        ordenId: pago.ordenId,
        monto: (montoCents / 100).toFixed(2),
        devolucion: referencia ? 'stripe' : 'caja',
        referencia,
        estatusOrden: estatus,
      };
    });
  }

  // ══════════════════════════════════════════════════════════════
  // PERFILES DE FACTURACIÓN (REUSABLES)
  // ══════════════════════════════════════════════════════════════

  async guardarPerfilFacturacion(
    dto: GuardarPerfilFacturacionDto,
    usuarioId: number,
  ) {
    const clienteId = await this.resolverClienteId(usuarioId);

    if (dto.esPrincipal) {
      await this.db
        .update(perfilesFacturacion)
        .set({ esPrincipal: false })
        .where(eq(perfilesFacturacion.clienteId, clienteId));
    }

    const [guardado] = await this.db
      .insert(perfilesFacturacion)
      .values({
        clienteId,
        rfc: dto.rfc,
        razonSocial: dto.razonSocial,
        usoCfdi: dto.usoCfdi,
        regimenFiscal: dto.regimenFiscal,
        codigoPostalFiscal: dto.codigoPostalFiscal,
        email: dto.email,
        esPrincipal: dto.esPrincipal ?? false,
      })
      .returning();

    return guardado;
  }

  async listarPerfilesFacturacion(usuarioId: number) {
    const [cliente] = await this.db
      .select()
      .from(clientes)
      .where(eq(clientes.userId, usuarioId))
      .limit(1);

    if (!cliente) return [];

    return await this.db
      .select()
      .from(perfilesFacturacion)
      .where(eq(perfilesFacturacion.clienteId, cliente.id));
  }

  async eliminarPerfilFacturacion(id: string, usuarioId: number) {
    const clienteId = await this.resolverClienteId(usuarioId);

    const [perfil] = await this.db
      .select()
      .from(perfilesFacturacion)
      .where(
        and(
          eq(perfilesFacturacion.id, id),
          eq(perfilesFacturacion.clienteId, clienteId),
        ),
      )
      .limit(1);

    if (!perfil) {
      throw new NotFoundException(
        'Ese perfil de facturación no existe o no te pertenece.',
      );
    }

    await archivarYBorrar(this.db, 'perfiles_facturacion', id, {
      motivo: 'BAJA POR EL CLIENTE',
      autorId: usuarioId,
    });
    return { success: true, message: 'Perfil de facturación eliminado.' };
  }

  // ══════════════════════════════════════════════════════════════
  // FACTURACIÓN (CFDI VÍA FACTURAPI)
  // ══════════════════════════════════════════════════════════════

  /**
   * Timbra la factura de una orden pagada. `deCola`: la emite el administrador desde la cola de
   * solicitudes, que ya comprobó quién la pidió (el cliente dueño o el personal de caja).
   */
  async crearFactura(
    dto: CrearFacturaDto,
    usuarioId: number,
    { deCola = false }: { deCola?: boolean } = {},
  ) {
    const [orden] = await this.db
      .select()
      .from(ordenes)
      .where(eq(ordenes.id, dto.ordenId))
      .limit(1);

    if (!orden) {
      throw new NotFoundException('La orden no existe.');
    }
    const clienteId = deCola
      ? (orden.clienteId ?? undefined)
      : await this.resolverClienteId(usuarioId);
    if (!deCola && orden.clienteId !== clienteId) {
      throw new BadRequestException('Esta orden no te pertenece.');
    }
    if (orden.estatus !== 'pagada') {
      throw new BadRequestException(
        'Solo se puede facturar una orden ya pagada.',
      );
    }

    // Validación para evitar null en el total
    if (orden.total === null) {
      throw new BadRequestException('El total de la orden no puede ser nulo.');
    }

    const previas = await this.db
      .select({ estatus: facturas.estatus })
      .from(facturas)
      .where(eq(facturas.ordenId, dto.ordenId));

    if (previas.some((f) => f.estatus !== 'cancelada')) {
      throw new BadRequestException(
        'Esta orden ya tiene una factura generada.',
      );
    }

    // Resuelve los datos fiscales: o vienen de un perfil guardado, o
    // llegan manuales en el body (y ambos casos se validan aquí).
    let datosFiscales: {
      rfc: string;
      razonSocial: string;
      usoCfdi: string;
      regimenFiscal: string;
      codigoPostalFiscal: string;
      email?: string | null;
    };

    if (dto.perfilFacturacionId && clienteId) {
      const [perfil] = await this.db
        .select()
        .from(perfilesFacturacion)
        .where(
          and(
            eq(perfilesFacturacion.id, dto.perfilFacturacionId),
            eq(perfilesFacturacion.clienteId, clienteId),
          ),
        )
        .limit(1);

      if (!perfil) {
        throw new NotFoundException(
          'Ese perfil de facturación no existe o no te pertenece.',
        );
      }

      datosFiscales = perfil;
    } else {
      if (
        !dto.rfc ||
        !dto.razonSocial ||
        !dto.usoCfdi ||
        !dto.regimenFiscal ||
        !dto.codigoPostalFiscal
      ) {
        throw new BadRequestException(
          'Faltan datos fiscales (rfc, razonSocial, usoCfdi, regimenFiscal, codigoPostalFiscal) o un perfilFacturacionId.',
        );
      }
      datosFiscales = {
        rfc: dto.rfc,
        razonSocial: dto.razonSocial,
        usoCfdi: dto.usoCfdi,
        regimenFiscal: dto.regimenFiscal,
        codigoPostalFiscal: dto.codigoPostalFiscal,
        email: dto.email,
      };
    }

    const total = parseFloat(orden.total);
    const subtotal = +(total / 1.16).toFixed(2);
    const iva = +(total - subtotal).toFixed(2);

    let facturapiInvoice: Invoice;
    try {
      facturapiInvoice = await this.facturapi.invoices.create({
        customer: {
          legal_name: datosFiscales.razonSocial,
          tax_id: datosFiscales.rfc,
          tax_system: datosFiscales.regimenFiscal,
          email: datosFiscales.email,
          address: { zip: datosFiscales.codigoPostalFiscal },
        },
        items: [
          {
            quantity: 1,
            product: {
              description: `Pedido #${dto.ordenId.slice(0, 8).toUpperCase()} - Restaurante El Quijote`,
              product_key: '90101501', // "Servicios de restaurante" (catálogo SAT)
              // Los precios de la carta ya incluyen IVA: Facturapi desglosa a partir del total,
              // así el CFDI ampara exactamente lo cobrado (antes salía por el subtotal).
              price: total,
              tax_included: true,
              taxes: [{ type: 'IVA', rate: 0.16 }],
            },
          },
        ],
        use: datosFiscales.usoCfdi,
        payment_form: await this.formaDePago(dto.ordenId),
        // Un reintento o un doble clic devuelve la misma factura en lugar de timbrar otra.
        // Tras cancelar una con errores, la llave cambia para poder timbrar la corregida.
        idempotency_key: `factura-orden-${dto.ordenId}-${previas.length}`,
      });
    } catch (err: unknown) {
      this.logger.error(`Facturapi al timbrar: ${resumenError(err)}`);
      const message = err instanceof Error ? err.message : 'error desconocido';
      throw new BadRequestException(
        `No se pudo generar la factura: ${message || 'error desconocido de Facturapi'}`,
      );
    }

    // Si mandó datos fiscales manuales y pidió guardarlos, crea el
    // perfil reusable para futuras facturas.
    if (dto.guardarComoPerfil && !dto.perfilFacturacionId && clienteId) {
      await this.db.insert(perfilesFacturacion).values({
        clienteId,
        rfc: datosFiscales.rfc,
        razonSocial: datosFiscales.razonSocial,
        usoCfdi: datosFiscales.usoCfdi,
        regimenFiscal: datosFiscales.regimenFiscal,
        codigoPostalFiscal: datosFiscales.codigoPostalFiscal,
        email: datosFiscales.email,
      });
    }

    const [facturaGuardada] = await this.db
      .insert(facturas)
      .values({
        ordenId: dto.ordenId,
        userId: usuarioId,
        folioFiscal: facturapiInvoice.uuid ?? null,
        // Serie y folio que asignó Facturapi: con ellos se busca la factura en el listado.
        serie: facturapiInvoice.series?.slice(0, 5) || null,
        folio:
          facturapiInvoice.folio_number != null
            ? String(facturapiInvoice.folio_number)
            : null,
        rfcEmisor: facturapiInvoice.issuer_info?.tax_id?.slice(0, 13) ?? null,
        facturapiInvoiceId: facturapiInvoice.id,
        rfcReceptor: datosFiscales.rfc,
        razonSocial: datosFiscales.razonSocial,
        usoCfdi: datosFiscales.usoCfdi,
        regimenFiscal: datosFiscales.regimenFiscal,
        subtotal: subtotal.toString(),
        iva: iva.toString(),
        total: total.toString(),
      })
      .returning();

    return facturaGuardada;
  }

  /**
   * Cancela un CFDI ante el SAT (vía Facturapi). Motivo 02: se emitió con errores y se volverá a
   * emitir (la solicitud de la orden regresa a la cola para corregir los datos); 03: la operación
   * no se llevó a cabo (por ejemplo, se reembolsó el pago).
   */
  async cancelarFactura(id: string, motivo: '02' | '03') {
    const [factura] = await this.db
      .select()
      .from(facturas)
      .where(eq(facturas.id, id))
      .limit(1);
    if (!factura) throw new NotFoundException('La factura no existe.');
    if (factura.estatus === 'cancelada') {
      throw new ConflictException('Esta factura ya está cancelada.');
    }
    if (!factura.facturapiInvoiceId) {
      throw new BadRequestException(
        'Esta factura no se timbró con Facturapi: cancélala en el portal del SAT.',
      );
    }

    let respuesta: Invoice;
    try {
      respuesta = await this.facturapi.invoices.cancel(
        factura.facturapiInvoiceId,
        { motive: motivo },
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '';
      throw new BadRequestException(
        `No se pudo cancelar la factura: ${message || 'error desconocido de Facturapi'}`,
      );
    }

    // Arriba de cierto monto el SAT pide que el receptor acepte: queda «pendiente» hasta entonces.
    const cancelada = respuesta.status === InvoiceStatus.CANCELED;
    if (cancelada) {
      await this.db
        .update(facturas)
        .set({ estatus: 'cancelada', fechaCancelacion: sql`now()` })
        .where(eq(facturas.id, id));
      if (motivo === '02') {
        await this.db
          .update(solicitudesFactura)
          .set({
            estatus: 'pendiente',
            facturaId: null,
            atendidaPor: null,
            atendidaEn: null,
          })
          .where(eq(solicitudesFactura.ordenId, factura.ordenId));
      }
    }
    return {
      id,
      estatus: cancelada ? 'cancelada' : 'vigente',
      cancelacion: respuesta.cancellation_status ?? null,
    };
  }

  /**
   * Forma de pago del SAT según el pago de mayor monto de la orden (en una cuenta dividida pagada
   * con varios métodos, el CFDI lleva el que cubrió la mayor parte).
   */
  private async formaDePago(ordenId: string): Promise<string> {
    const filas = await this.db
      .select({
        monto: pagos.monto,
        nombre: metodosPago.nombre,
        tipo: metodosPago.tipo,
      })
      .from(pagos)
      .leftJoin(metodosPago, eq(pagos.metodoPagoId, metodosPago.id))
      .where(and(eq(pagos.ordenId, ordenId), eq(pagos.estatus, 'completado')));
    const mayor = filas.reduce<(typeof filas)[number] | undefined>(
      (max, fila) =>
        !max || Number(fila.monto) > Number(max.monto) ? fila : max,
      undefined,
    );
    return formaDePagoSat(mayor?.nombre ?? '', mayor?.tipo ?? '');
  }

  async obtenerFacturaPorOrden(ordenId: string, usuarioId: number) {
    const [factura] = await this.db
      .select()
      .from(facturas)
      .where(and(eq(facturas.ordenId, ordenId), eq(facturas.userId, usuarioId)))
      .limit(1);

    if (!factura) {
      throw new NotFoundException('No hay factura generada para esta orden.');
    }

    return factura;
  }

  // Descarga el PDF/XML bajo demanda directo de Facturapi (no guardamos
  // el archivo nosotros mismos, solo el ID de la factura en Facturapi).
  async descargarFacturaArchivo(
    ordenId: string,
    tipo: 'pdf' | 'xml',
    usuarioId: number,
  ): Promise<Buffer> {
    const factura = await this.obtenerFacturaPorOrden(ordenId, usuarioId);
    return this.archivoDeFacturapi(factura.facturapiInvoiceId, tipo);
  }

  /** Facturapi manda la factura (PDF y XML adjuntos) al correo que se indique. */
  async enviarFacturaPorCorreo(id: string, email: string) {
    const [factura] = await this.db
      .select({ facturapiInvoiceId: facturas.facturapiInvoiceId })
      .from(facturas)
      .where(eq(facturas.id, id))
      .limit(1);
    if (!factura?.facturapiInvoiceId)
      throw new NotFoundException('La factura no existe.');
    try {
      await this.facturapi.invoices.sendByEmail(factura.facturapiInvoiceId, {
        email,
      });
    } catch (err: unknown) {
      this.logger.error(`Facturapi al enviar por correo: ${resumenError(err)}`);
      throw new BadRequestException(
        'Facturapi no pudo enviar el correo. Revisa la dirección y vuelve a intentarlo.',
      );
    }
    return { enviado: true, email };
  }

  /** El administrador descarga el PDF o el XML de cualquier factura, por su id. */
  async descargarFacturaAdmin(id: string, tipo: 'pdf' | 'xml') {
    const [factura] = await this.db
      .select({ facturapiInvoiceId: facturas.facturapiInvoiceId })
      .from(facturas)
      .where(eq(facturas.id, id))
      .limit(1);
    if (!factura) throw new NotFoundException('La factura no existe.');
    return this.archivoDeFacturapi(factura.facturapiInvoiceId, tipo);
  }

  private async archivoDeFacturapi(
    facturapiInvoiceId: string | null,
    tipo: 'pdf' | 'xml',
  ): Promise<Buffer> {
    if (!facturapiInvoiceId) {
      throw new BadRequestException(
        'Esta factura no tiene un ID de Facturapi asociado.',
      );
    }
    const archivo: unknown =
      tipo === 'pdf'
        ? await this.facturapi.invoices.downloadPdf(facturapiInvoiceId)
        : await this.facturapi.invoices.downloadXml(facturapiInvoiceId);
    return aBuffer(archivo);
  }
}
