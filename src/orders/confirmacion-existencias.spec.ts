import { BadRequestException } from '@nestjs/common';

import { ROLES } from '../common/constants/roles';
import {
  descontarExistencias,
  devolverExistencias,
  verificarExistencias,
} from './existencias';
import { OrdersService } from './orders.service';

/**
 * BD simulada: cada consulta (select, update…returning) resuelve el siguiente resultado de la cola;
 * los `set` quedan anotados para comprobar qué se escribió.
 */
function bd(resultados: unknown[]) {
  const cola = [...resultados];
  const sets: unknown[] = [];
  const valores: unknown[] = [];
  const cadena = () => {
    const c = {} as Record<string, jest.Mock> & PromiseLike<unknown>;
    for (const m of [
      'from',
      'where',
      'limit',
      'returning',
      'leftJoin',
      'orderBy',
    ])
      c[m] = jest.fn(() => c);
    c.set = jest.fn((d: unknown) => {
      sets.push(d);
      return c;
    });
    c.values = jest.fn((d: unknown) => {
      valores.push(d);
      return c;
    });
    (c as { then: PromiseLike<unknown>['then'] }).then = (ok, mal) =>
      Promise.resolve(cola.shift() ?? []).then(ok, mal);
    return c;
  };
  const db: Record<string, unknown> = {
    select: jest.fn(cadena),
    update: jest.fn(cadena),
    insert: jest.fn(cadena),
  };
  db.transaction = (fn: (tx: unknown) => unknown) => fn(db);
  return { db, sets, valores, cola };
}

const reglas = {
  obtener: jest
    .fn()
    .mockResolvedValue({ pedidos: { cantidadMaxPorPlatillo: 99 } }),
  validarCocinaAbierta: jest.fn().mockResolvedValue(undefined),
};
const cliente = { id: 7, roleId: ROLES.CLIENTE };
const mesero = { id: 3, roleId: ROLES.MESERO };

describe('existencias de los platillos ligados al inventario (cajitas)', () => {
  const kids = { id: 10, nombre: 'CAJITA KIDS', productoId: 4 };

  it('sin platillos ligados no consulta el inventario', async () => {
    const { db, cola } = bd([[{ id: 1, nombre: 'SOPA', productoId: null }]]);
    await verificarExistencias(db as never, [{ platilloId: 1, cantidad: 3 }]);
    expect(cola).toHaveLength(0);
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it('suma las líneas del mismo producto y rechaza si no alcanza', async () => {
    const { db } = bd([[kids], [{ id: 4, stock: '2.000' }]]);
    await expect(
      verificarExistencias(db as never, [
        { platilloId: 10, cantidad: 2 },
        { platilloId: 10, cantidad: 1 },
      ]),
    ).rejects.toThrow('CAJITA KIDS se agotó por ahora.');
  });

  it('acepta si alcanza', async () => {
    const { db } = bd([[kids], [{ id: 4, stock: '3' }]]);
    await expect(
      verificarExistencias(db as never, [{ platilloId: 10, cantidad: 3 }]),
    ).resolves.toBeUndefined();
  });

  it('descuenta una sola vez, lo anota como venta y marca el pedido', async () => {
    const { db, sets, valores } = bd([
      [{ hecho: false }],
      [{ platilloId: 10, cantidad: 2 }],
      [kids],
      [{ stock: '3.000' }], // update del inventario
      [], // movimiento
      [], // marca del pedido
    ]);
    await descontarExistencias(db as never, 'abcdef12-pedido', true, 7);
    expect(sets.at(-1)).toEqual({ inventarioDescontado: true });
    expect(valores).toEqual([
      expect.objectContaining({
        productoId: 4,
        tipo: 'venta',
        cantidad: '-2.000',
        existencias: '3.000',
        referencia: 'Pedido ABCDEF12',
        usuarioId: 7,
      }),
    ]);

    const yaHecho = bd([[{ hecho: true }]]);
    await descontarExistencias(yaHecho.db as never, 'o-1');
    expect(yaHecho.sets).toHaveLength(0);
  });

  it('estricto: si otro pedido se llevó la última, lanza (la transacción se deshace)', async () => {
    const { db, sets } = bd([
      [{ hecho: false }],
      [{ platilloId: 10, cantidad: 1 }],
      [kids],
      [], // el update con stock >= 1 no encontró fila
    ]);
    await expect(descontarExistencias(db as never, 'o-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(sets).not.toContainEqual({ inventarioDescontado: true });
  });

  it('al cancelar devuelve lo descontado; si no se había descontado, nada', async () => {
    const { db, sets, valores } = bd([
      [{ hecho: true }],
      [{ platilloId: 10, cantidad: 2 }],
      [kids],
      [{ stock: '5.000' }],
      [],
      [],
    ]);
    await devolverExistencias(db as never, 'o-1', 9);
    expect(sets.at(-1)).toEqual({ inventarioDescontado: false });
    expect(valores).toEqual([
      expect.objectContaining({
        tipo: 'devolucion',
        cantidad: '2.000',
        usuarioId: 9,
      }),
    ]);

    const sinDescontar = bd([[{ hecho: false }]]);
    await devolverExistencias(sinDescontar.db as never, 'o-1');
    expect(sinDescontar.sets).toHaveLength(0);
  });
});

describe('pedido de mesa: confirmación del mesero y del cliente', () => {
  const carrito = {
    id: 'o-1',
    tipo: 'mesa',
    estatus: 'pendiente',
    clienteId: 'cli-7',
  };

  it('el cliente lo envía y queda «por confirmar»: cocina aún no lo ve', async () => {
    const { db, sets } = bd([
      [carrito],
      [{ id: 'cli-7' }], // es su pedido
      [{ id: 1 }], // tiene platillos
      [{ hecho: true }], // existencias ya resueltas
      [],
    ]);
    const r = await new OrdersService(
      db as never,
      reglas as never,
    ).confirmarOrdenMesa('o-1', cliente);
    expect(r.estatus).toBe('por_confirmar');
    expect(sets.at(-1)).toMatchObject({ estatus: 'por_confirmar' });
    expect(sets.at(-1)).not.toHaveProperty('confirmadoMeseroEn');
  });

  it('el mesero lo confirma y pasa a cocina, con quién y cuándo', async () => {
    const { db, sets } = bd([[{ id: 'o-1' }]]);
    await new OrdersService(db as never, reglas as never).confirmarPorMesero(
      'o-1',
      mesero,
    );
    expect(sets[0]).toMatchObject({
      estatus: 'abierta',
      confirmadoMeseroPor: 3,
      confirmadoMeseroEn: expect.any(String) as unknown,
    });
  });

  it('el mesero no puede confirmar un pedido que no espera confirmación', async () => {
    const { db } = bd([[], [{ estatus: 'abierta' }]]);
    await expect(
      new OrdersService(db as never, reglas as never).confirmarPorMesero(
        'o-1',
        mesero,
      ),
    ).rejects.toThrow('Este pedido no está esperando confirmación del mesero.');
  });

  it('el cliente solo confirma después del mesero, y una vez', async () => {
    const sinMesero = bd([
      [{ ...carrito, estatus: 'por_confirmar', confirmadoMeseroEn: null }],
      [{ id: 'cli-7' }],
    ]);
    await expect(
      new OrdersService(
        sinMesero.db as never,
        reglas as never,
      ).confirmarPorCliente('o-1', cliente),
    ).rejects.toThrow('El mesero todavía no ha confirmado este pedido.');

    const conMesero = bd([
      [
        {
          ...carrito,
          estatus: 'abierta',
          confirmadoMeseroEn: '2026-12-04T19:00:00Z',
          confirmadoClienteEn: null,
        },
      ],
      [{ id: 'cli-7' }],
      [],
    ]);
    const r = await new OrdersService(
      conMesero.db as never,
      reglas as never,
    ).confirmarPorCliente('o-1', cliente);
    expect(conMesero.sets).toHaveLength(1);
    expect(r.confirmadoClienteEn).toEqual(expect.any(String));
  });

  it('un pedido «por confirmar» se cancela sin límite de tiempo y devuelve existencias', async () => {
    const { db, sets } = bd([
      [
        {
          ...carrito,
          estatus: 'por_confirmar',
          tiempoApertura: '2020-01-01T00:00:00Z',
        },
      ],
      [{ id: 'cli-7' }],
      [{ hecho: false }], // nada que devolver
      [],
    ]);
    await new OrdersService(db as never, reglas as never).cancelarOrden(
      'o-1',
      cliente,
      'Me equivoqué',
    );
    expect(sets.at(-1)).toMatchObject({ estatus: 'cancelada' });
  });
});
