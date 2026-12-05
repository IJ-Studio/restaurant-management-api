import { BadRequestException, HttpException } from '@nestjs/common';
import Stripe from 'stripe';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ROLES } from '../common/constants/roles';
import { CrearFacturaDto } from './dto/pagos.dto';
import { Readable } from 'stream';
import { aBuffer, formaDePagoSat, PagosService } from './pagos.service';

process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
process.env.FACTURAPI_TEST_KEY = 'sk_test_falso';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_falso';

function setup(rowsQueue: unknown[][], eventsInserted: unknown[][] = []) {
  const results = [...rowsQueue];
  const where = jest.fn(() => {
    const rows = results.shift() ?? [];
    return Object.assign(Promise.resolve(rows), {
      limit: jest.fn().mockResolvedValue(rows),
      for: jest.fn().mockResolvedValue(rows),
    });
  });

  const insertReturning = jest.fn();
  for (const result of eventsInserted) {
    insertReturning.mockResolvedValueOnce(result);
  }
  const onConflictDoNothing = jest
    .fn()
    .mockReturnValue({ returning: insertReturning });
  const insertValues = jest.fn(() =>
    Object.assign(Promise.resolve(undefined), {
      onConflictDoNothing,
      returning: insertReturning,
    }),
  );

  const updateWhere = jest.fn().mockResolvedValue(undefined);
  const set = jest.fn().mockReturnValue({ where: updateWhere });
  const deleteWhere = jest.fn().mockResolvedValue(undefined);
  const del = jest.fn().mockReturnValue({ where: deleteWhere });

  const db = {
    select: () => ({ from: () => ({ where, leftJoin: () => ({ where }) }) }),
    insert: () => ({ values: insertValues }),
    update: () => ({ set }),
    delete: del,
    transaction: (fn: (tx: unknown) => unknown) => fn(db),
  };
  const service = new PagosService(db as never);

  const create = jest.fn().mockResolvedValue({
    client_secret: 'secret',
    status: 'requires_confirmation',
  });
  const constructEvent = jest.fn();
  const refund = jest.fn().mockResolvedValue({ id: 're_1' });
  (
    service as unknown as {
      stripe: {
        paymentIntents: { create: typeof create };
        webhooks: { constructEvent: typeof constructEvent };
        refunds: { create: typeof refund };
      };
    }
  ).stripe = {
    paymentIntents: { create },
    webhooks: { constructEvent },
    refunds: { create: refund },
  };

  const facturar = jest
    .fn()
    .mockResolvedValue({ id: 'inv_1', uuid: 'UUID-1', total: 100.01 });
  (
    service as unknown as {
      facturapi: { invoices: { create: typeof facturar } };
    }
  ).facturapi = { invoices: { create: facturar } };

  return {
    service,
    create,
    constructEvent,
    set,
    insertValues,
    refund,
    facturar,
  };
}

describe('PagosService.crearIntentoPago (DT-16)', () => {
  it('rechaza una dirección de envío que no es del cliente de la orden', async () => {
    const propia = {
      id: 'orden-1',
      clienteId: 'cli-7',
      estatus: 'pendiente',
      total: '50.00',
    };
    // orden, cliente del usuario, platillos del pedido (ninguno) y búsqueda de la dirección
    // (no la encuentra para cli-7).
    const { service, create, set } = setup([
      [propia],
      [{ id: 'cli-7' }],
      [],
      [],
    ]);

    await expect(
      service.crearIntentoPago(
        { ordenId: 'orden-1', direccionId: 99 },
        7,
        ROLES.CLIENTE,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(set).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('acepta la dirección propia y la guarda en la orden', async () => {
    const propia = {
      id: 'orden-1',
      clienteId: 'cli-7',
      estatus: 'pendiente',
      total: '50.00',
    };
    const { service, set } = setup([
      [propia],
      [{ id: 'cli-7' }],
      [], // platillos del pedido
      [{ id: 5 }],
    ]);

    await service.crearIntentoPago(
      { ordenId: 'orden-1', direccionId: 5 },
      7,
      ROLES.CLIENTE,
    );
    expect(set).toHaveBeenCalledWith({ direccionEnvioId: 5 });
  });

  it('el cajero puede cobrar una orden abierta que no le pertenece', async () => {
    const orden = {
      id: 'orden-1',
      clienteId: 'cli-1',
      estatus: 'abierta',
      total: '116.00',
    };
    const { service, create } = setup([[orden]]);

    const result = await service.crearIntentoPago(
      { ordenId: 'orden-1' },
      8,
      ROLES.CAJERO,
    );

    expect(create).toHaveBeenCalled();
    expect(result).toEqual({
      clientSecret: 'secret',
      status: 'requires_confirmation',
    });
  });

  it.each(['lista', 'entregada'])(
    'el cajero puede cobrar con tarjeta una orden %s (el flujo normal de la mesa)',
    async (estatus) => {
      const orden = {
        id: 'orden-1',
        clienteId: null,
        estatus,
        total: '215.00',
      };
      const { service, create } = setup([[orden], []]);

      await service.crearIntentoPago({ ordenId: 'orden-1' }, 8, ROLES.CAJERO);

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 21500 }),
        expect.anything(),
      );
    },
  );

  it('el cajero no puede cobrar con tarjeta un pedido con pagos parciales en caja', async () => {
    const orden = {
      id: 'orden-1',
      clienteId: null,
      estatus: 'entregada',
      total: '215.00',
    };
    const { service, create } = setup([[orden], [{ id: 'pago-1' }]]);

    await expect(
      service.crearIntentoPago({ ordenId: 'orden-1' }, 8, ROLES.CAJERO),
    ).rejects.toThrow('Este pedido ya tiene pagos en caja');
    expect(create).not.toHaveBeenCalled();
  });

  it('una orden pagada o cancelada no admite tarjeta', async () => {
    const orden = {
      id: 'orden-1',
      clienteId: null,
      estatus: 'pagada',
      total: '215.00',
    };
    const { service, create } = setup([[orden]]);

    await expect(
      service.crearIntentoPago({ ordenId: 'orden-1' }, 8, ROLES.CAJERO),
    ).rejects.toThrow('ya no admite pago');
    expect(create).not.toHaveBeenCalled();
  });

  it('el cajero puede cobrar una orden en para_cobrar', async () => {
    const orden = {
      id: 'orden-1',
      clienteId: 'cli-1',
      estatus: 'para_cobrar',
      total: '50.00',
    };
    const { service, create } = setup([[orden]]);

    await service.crearIntentoPago({ ordenId: 'orden-1' }, 8, ROLES.CAJERO);

    expect(create).toHaveBeenCalled();
  });

  it('el cliente sigue pagando solo sus órdenes pendientes', async () => {
    const propia = {
      id: 'orden-1',
      clienteId: 'cli-7',
      estatus: 'pendiente',
      total: '50.00',
    };
    const { service, create } = setup([[propia], [{ id: 'cli-7' }]]);

    await service.crearIntentoPago({ ordenId: 'orden-1' }, 7, ROLES.CLIENTE);

    expect(create).toHaveBeenCalled();
  });

  it('el cliente no puede pagar la orden de otro → 400', async () => {
    const ajena = {
      id: 'orden-1',
      clienteId: 'cli-8',
      estatus: 'pendiente',
      total: '50.00',
    };
    const { service, create } = setup([[ajena], [{ id: 'cli-7' }]]);

    const error: unknown = await service
      .crearIntentoPago({ ordenId: 'orden-1' }, 7, ROLES.CLIENTE)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('el cliente no puede pagar una orden propia ya abierta → 400', async () => {
    const propia = {
      id: 'orden-1',
      clienteId: 'cli-7',
      estatus: 'abierta',
      total: '50.00',
    };
    const { service, create } = setup([[propia], [{ id: 'cli-7' }]]);

    const error: unknown = await service
      .crearIntentoPago({ ordenId: 'orden-1' }, 7, ROLES.CLIENTE)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('el cajero no puede cobrar una orden ya pagada → 400', async () => {
    const pagada = {
      id: 'orden-1',
      clienteId: 'cli-1',
      estatus: 'pagada',
      total: '50.00',
    };
    const { service, create } = setup([[pagada]]);

    const error: unknown = await service
      .crearIntentoPago({ ordenId: 'orden-1' }, 8, ROLES.CAJERO)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('PagosService.crearIntentoPago: tarjeta rechazada', () => {
  it('fondos insuficientes → 402 con mensaje claro, sin el detalle de Stripe', async () => {
    const orden = {
      id: 'orden-1',
      estatus: 'entregada',
      total: '25.50',
      clienteId: null,
    };
    const { service, create } = setup([[orden], []]);
    create.mockRejectedValueOnce(
      new Stripe.errors.StripeCardError({
        type: 'card_error',
        code: 'card_declined',
        decline_code: 'insufficient_funds',
        message: 'Your card has insufficient funds.',
      }),
    );

    const error: unknown = await service
      .crearIntentoPago(
        { ordenId: 'orden-1', paymentMethodId: 'pm_x' },
        1,
        ROLES.CAJERO,
      )
      .catch((e: unknown) => e);

    expect((error as HttpException).getStatus()).toBe(402);
    expect((error as Error).message).toBe(
      'La tarjeta no tiene fondos suficientes.',
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        confirm: true,
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
      }),
      expect.anything(),
    );
  });
});

describe('PagosService.manejarWebhookStripe (DT-D10 / NH-11 / NH-12)', () => {
  const eventoExitoso = {
    id: 'evt-1',
    type: 'payment_intent.succeeded',
    data: {
      object: { id: 'pi_1', amount: 11600, metadata: { ordenId: 'orden-1' } },
    },
  };

  it('no arranca sin STRIPE_WEBHOOK_SECRET', () => {
    const anterior = process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_WEBHOOK_SECRET;

    try {
      expect(() => new PagosService({} as never)).toThrow(
        'STRIPE_WEBHOOK_SECRET',
      );
    } finally {
      process.env.STRIPE_WEBHOOK_SECRET = anterior;
    }
  });

  it('firma inválida → 400 genérico, sin el detalle interno', async () => {
    const { service, constructEvent } = setup([]);
    constructEvent.mockImplementation(() => {
      throw new Error('detalle interno de stripe');
    });

    const error: unknown = await service
      .manejarWebhookStripe(Buffer.from(''), 'firma-mala')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe('Firma de webhook inválida.');
    expect((error as Error).message).not.toContain('detalle interno');
  });

  it('un evento repetido no vuelve a procesar la orden', async () => {
    const { service, constructEvent, set } = setup([], [[]]);
    constructEvent.mockReturnValue(eventoExitoso);

    const result = await service.manejarWebhookStripe(Buffer.from(''), 'firma');

    expect(result).toEqual({ received: true, duplicate: true });
    expect(set).not.toHaveBeenCalled();
  });

  const metodoStripe = { id: 12 };

  it('payment_intent.succeeded registra el pago y cierra el pedido', async () => {
    const orden = { id: 'orden-1', estatus: 'abierta', total: '116.00' };
    const { service, constructEvent, set, insertValues, refund } = setup(
      [[metodoStripe], [orden], []],
      [[{ eventId: 'evt-1' }]],
    );
    constructEvent.mockReturnValue(eventoExitoso);

    const result = await service.manejarWebhookStripe(Buffer.from(''), 'firma');

    expect(result).toEqual({ received: true });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ estatus: 'pagada' }),
    );
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        ordenId: 'orden-1',
        monto: '116.00',
        idTransaccionPasarela: 'pi_1',
      }),
    );
    expect(refund).not.toHaveBeenCalled();
  });

  it('el mismo intento ya registrado (otro evento) no duplica el pago', async () => {
    const orden = { id: 'orden-1', estatus: 'pagada', total: '116.00' };
    const { service, constructEvent, set, insertValues, refund } = setup(
      [[metodoStripe], [orden], [{ intento: 'pi_1' }]],
      [[{ eventId: 'evt-9' }]],
    );
    constructEvent.mockReturnValue(eventoExitoso);

    await service.manejarWebhookStripe(Buffer.from(''), 'firma');

    expect(set).not.toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledTimes(1); // solo el evento
    expect(refund).not.toHaveBeenCalled();
  });

  it('si el pedido ya se cobró en caja, no lo vuelve a cobrar: reembolsa el intento', async () => {
    const orden = { id: 'orden-1', estatus: 'pagada', total: '116.00' };
    const { service, constructEvent, set, refund } = setup(
      [[metodoStripe], [orden], [{ intento: null }]],
      [[{ eventId: 'evt-1' }]],
    );
    constructEvent.mockReturnValue(eventoExitoso);

    await service.manejarWebhookStripe(Buffer.from(''), 'firma');

    expect(set).not.toHaveBeenCalled();
    expect(refund).toHaveBeenCalledWith(
      { payment_intent: 'pi_1', reason: 'duplicate' },
      { idempotencyKey: 'cobro-doble-pi_1' },
    );
  });

  it('un cobro menor al total (el pedido creció) se registra sin cerrar el pedido', async () => {
    const orden = { id: 'orden-1', estatus: 'abierta', total: '150.00' };
    const { service, constructEvent, set } = setup(
      [[metodoStripe], [orden], []],
      [[{ eventId: 'evt-1' }]],
    );
    constructEvent.mockReturnValue(eventoExitoso);

    await service.manejarWebhookStripe(Buffer.from(''), 'firma');

    expect(set).toHaveBeenCalledWith(
      expect.not.objectContaining({ estatus: 'pagada' }),
    );
  });

  it('payment_intent.payment_failed no actualiza la orden', async () => {
    const eventoFallido = {
      id: 'evt-2',
      type: 'payment_intent.payment_failed',
      data: { object: { id: 'pi_2', metadata: { ordenId: 'orden-1' } } },
    };
    const { service, constructEvent, set } = setup(
      [],
      [[{ eventId: 'evt-2' }]],
    );
    constructEvent.mockReturnValue(eventoFallido);

    const result = await service.manejarWebhookStripe(Buffer.from(''), 'firma');

    expect(result).toEqual({ received: true });
    expect(set).not.toHaveBeenCalled();
  });
});

describe('PagosService.crearFactura: el CFDI ampara lo cobrado', () => {
  it('manda el total con IVA incluido, la forma del pago mayor y una llave de idempotencia', async () => {
    const orden = {
      id: 'o-1',
      estatus: 'pagada',
      total: '100.01',
      clienteId: null,
    };
    const { service, facturar } = setup(
      [
        [orden],
        [],
        [
          { monto: '33.34', nombre: 'EFECTIVO', tipo: 'efectivo' },
          { monto: '66.67', nombre: 'Tarjeta débito', tipo: 'tarjeta' },
        ],
      ],
      [[{ id: 'fac-1' }]],
    );

    await service.crearFactura(
      {
        ordenId: 'o-1',
        rfc: 'EKU9003173C9',
        razonSocial: 'ESCUELA KEMPER URGATE',
        usoCfdi: 'G03',
        regimenFiscal: '601',
        codigoPostalFiscal: '42501',
      },
      5,
      { deCola: true },
    );

    const [enviado] = facturar.mock.calls[0] as [
      {
        payment_form: string;
        idempotency_key: string;
        items: { product: { price: number; tax_included: boolean } }[];
      },
    ];
    expect(enviado.payment_form).toBe('28');
    expect(enviado.idempotency_key).toBe('factura-orden-o-1-0');
    expect(enviado.items[0].product).toMatchObject({
      price: 100.01,
      tax_included: true,
    });
  });
});

describe('PagosService: serie, folio y descarga de la factura', () => {
  it('guarda la serie, el folio y el RFC emisor que asigna Facturapi', async () => {
    const orden = {
      id: 'o-1',
      estatus: 'pagada',
      total: '200.00',
      clienteId: null,
    };
    const { service, facturar, insertValues } = setup(
      [
        [orden],
        [],
        [{ monto: '200.00', nombre: 'Efectivo', tipo: 'efectivo' }],
      ],
      [[{ id: 'fac-1' }]],
    );
    facturar.mockResolvedValueOnce({
      id: 'inv_1',
      uuid: 'UUID-1',
      series: 'A',
      folio_number: 12,
      issuer_info: { tax_id: 'EKU9003173C9' },
    });
    await service.crearFactura(
      {
        ordenId: 'o-1',
        rfc: 'XAXX010101000',
        razonSocial: 'PUBLICO EN GENERAL',
        usoCfdi: 'S01',
        regimenFiscal: '616',
        codigoPostalFiscal: '06000',
      },
      5,
      { deCola: true },
    );
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        serie: 'A',
        folio: '12',
        rfcEmisor: 'EKU9003173C9',
        folioFiscal: 'UUID-1',
      }),
    );
  });

  it('convierte a bytes lo que entrega el SDK: stream de Node o Blob', async () => {
    await expect(
      aBuffer(Readable.from([Buffer.from('%PD'), Buffer.from('F')])),
    ).resolves.toEqual(Buffer.from('%PDF'));
    await expect(aBuffer(new Blob(['<cfdi/>']))).resolves.toEqual(
      Buffer.from('<cfdi/>'),
    );
    await expect(aBuffer({})).rejects.toThrow('formato desconocido');
  });

  it('Facturapi manda la factura al correo; si falla, un mensaje claro', async () => {
    const { service } = setup([
      [{ facturapiInvoiceId: 'inv_1' }],
      [{ facturapiInvoiceId: 'inv_1' }],
      [],
    ]);
    const sendByEmail = jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('email inválido'));
    (
      service as unknown as {
        facturapi: { invoices: Record<string, unknown> };
      }
    ).facturapi.invoices.sendByEmail = sendByEmail;
    await expect(
      service.enviarFacturaPorCorreo('fac-1', 'ana@correo.mx'),
    ).resolves.toEqual({ enviado: true, email: 'ana@correo.mx' });
    expect(sendByEmail).toHaveBeenCalledWith('inv_1', {
      email: 'ana@correo.mx',
    });
    await expect(
      service.enviarFacturaPorCorreo('fac-1', 'x@y.mx'),
    ).rejects.toThrow('Facturapi no pudo enviar el correo');
    await expect(
      service.enviarFacturaPorCorreo('fac-2', 'x@y.mx'),
    ).rejects.toThrow('La factura no existe.');
  });

  it('el administrador descarga cualquier factura; si no existe, 404', async () => {
    const { service } = setup([[{ facturapiInvoiceId: 'inv_1' }], []]);
    const downloadPdf = jest.fn().mockResolvedValue(new Uint8Array([37, 80]));
    (
      service as unknown as {
        facturapi: { invoices: Record<string, unknown> };
      }
    ).facturapi.invoices.downloadPdf = downloadPdf;
    await expect(
      service.descargarFacturaAdmin('fac-1', 'pdf'),
    ).resolves.toEqual(Buffer.from([37, 80]));
    expect(downloadPdf).toHaveBeenCalledWith('inv_1');
    await expect(service.descargarFacturaAdmin('fac-2', 'pdf')).rejects.toThrow(
      'La factura no existe.',
    );
  });
});

describe('formaDePagoSat (CFDI)', () => {
  it.each([
    ['Efectivo', 'efectivo', '01'],
    ['Tarjeta débito', 'tarjeta', '28'],
    ['Tarjeta crédito', 'tarjeta', '04'],
    ['TARJETA', 'tarjeta', '04'],
    ['Transferencia', 'digital', '03'],
    ['Mercado Pago', 'digital', '31'],
    ['Tarjeta en línea (Stripe)', 'online', '31'],
    ['', '', '99'],
  ])('%s → %s', (nombre, tipo, clave) => {
    expect(formaDePagoSat(nombre, tipo)).toBe(clave);
  });
});

describe('CrearFacturaDto: catálogos del SAT', () => {
  const validar = (datos: Record<string, unknown>) =>
    validate(
      plainToInstance(CrearFacturaDto, {
        ordenId: '0b7c1f3e-8f9e-4c55-9d7e-2a6b1c3d4e5f',
        rfc: 'xaxx010101000',
        razonSocial: 'Público en general',
        usoCfdi: 'g03',
        regimenFiscal: '616',
        codigoPostalFiscal: '43000',
        ...datos,
      }),
    ).then((errores) => errores.map((e) => e.property));

  it('acepta datos válidos (normaliza RFC y uso a mayúsculas)', async () => {
    await expect(validar({})).resolves.toEqual([]);
  });

  it.each([
    ['rfc', 'XAXX0101010'],
    ['rfc', 'XAXX01010100$'],
    ['usoCfdi', 'Z99'],
    ['regimenFiscal', '699'],
    ['codigoPostalFiscal', '4300A'],
  ])('rechaza %s = %s', async (campo, valor) => {
    await expect(validar({ [campo]: valor })).resolves.toContain(campo);
  });
});

describe('PagosService.reembolsarPago', () => {
  const pagoStripe = {
    id: 40,
    ordenId: 'orden-1',
    monto: '116.00',
    propina: '0.00',
    estatus: 'completado',
    pasarela: 'stripe',
    idTransaccionPasarela: 'pi_9',
  };
  const pagoCaja = {
    ...pagoStripe,
    id: 41,
    monto: '50.00',
    propina: '5.00',
    pasarela: null,
    idTransaccionPasarela: null,
  };
  const motivo = { motivo: 'Cobro equivocado' };

  it('un cobro de Stripe se reembolsa en Stripe y el pedido vuelve a cobrarse', async () => {
    const { service, set, refund } = setup([
      [pagoStripe],
      [],
      [{ estatus: 'pagada', propina: '0.00' }],
    ]);

    const r = await service.reembolsarPago(40, motivo, 1);

    expect(refund).toHaveBeenCalledWith(
      { payment_intent: 'pi_9', amount: 11600 },
      { idempotencyKey: `reembolso-pago-${pagoStripe.id}` },
    );
    expect(set).toHaveBeenCalledWith({ estatus: 'reembolsado' });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ estatus: 'entregada', tiempoCierre: null }),
    );
    expect(r).toMatchObject({ devolucion: 'stripe', monto: '116.00' });
  });

  it('un pago de caja solo se registra (monto + propina) y descuenta la propina del pedido', async () => {
    const { service, set, refund } = setup([
      [pagoCaja],
      [],
      [{ estatus: 'para_cobrar', propina: '5.00' }],
    ]);

    const r = await service.reembolsarPago(41, motivo, 1);

    expect(refund).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ estatus: 'para_cobrar', propina: '0.00' }),
    );
    expect(r).toMatchObject({ devolucion: 'caja', monto: '55.00' });
  });

  it('con cancelarPedido el pedido queda cancelado con el motivo', async () => {
    const { service, set } = setup([
      [pagoStripe],
      [],
      [{ estatus: 'pagada', propina: '0.00' }],
    ]);

    await service.reembolsarPago(40, { ...motivo, cancelarPedido: true }, 1);

    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        estatus: 'cancelada',
        motivoCancelacion: 'Cobro equivocado',
      }),
    );
  });

  it('no reembolsa dos veces el mismo pago', async () => {
    const { service, refund } = setup([
      [{ ...pagoStripe, estatus: 'reembolsado' }],
    ]);

    await expect(service.reembolsarPago(40, motivo, 1)).rejects.toThrow(
      'Este pago ya se reembolsó.',
    );
    expect(refund).not.toHaveBeenCalled();
  });

  it('con una factura vigente pide cancelarla primero', async () => {
    const { service, refund } = setup([[pagoStripe], [{ id: 'fac-1' }]]);

    await expect(service.reembolsarPago(40, motivo, 1)).rejects.toThrow(
      /factura vigente/,
    );
    expect(refund).not.toHaveBeenCalled();
  });
});
