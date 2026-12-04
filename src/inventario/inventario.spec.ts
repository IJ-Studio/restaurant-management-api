import { BadRequestException, ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ROLES } from '../common/constants/roles';
import { InventarioController } from './inventario.controller';
import { OrdenCompraDto, ProductoDto } from './inventario.dto';
import { InventarioService } from './inventario.service';

const errores = async <T extends object>(cls: new () => T, cuerpo: object) =>
  (await validate(plainToInstance(cls, cuerpo))).map((e) => e.property);

describe('inventario del administrador', () => {
  it('el producto rechaza existencias y costos negativos y normaliza el nombre', async () => {
    expect(
      await errores(ProductoDto, { stock: -1, costPerUnit: -0.5 }),
    ).toEqual(expect.arrayContaining(['stock', 'costPerUnit']));
    expect(
      plainToInstance(ProductoDto, { name: ' tomate  saladet ' }).name,
    ).toBe('TOMATE SALADET');
  });

  it('la orden valida cada artículo', async () => {
    expect(
      await errores(OrdenCompraDto, {
        items: [{ productName: 'X', quantity: -1, unit: 'kg', unitCost: 10 }],
      }),
    ).toContain('items');
    expect(await errores(OrdenCompraDto, { status: 'perdida' })).toContain(
      'status',
    );
    expect(await errores(OrdenCompraDto, { status: 'en_camino' })).toEqual([]);
  });

  it('el alta exige nombre y categoría (no se hereda un @IsOptional)', async () => {
    const s = new InventarioService({} as never);
    await expect(s.crearProducto({ name: 'X' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(s.crearProveedor({})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('borrar algo con historial responde 409 en lugar de 500', async () => {
    const db = {
      select: () => ({
        from: () => ({ where: () => ({ limit: () => Promise.resolve([]) }) }),
      }),
      execute: jest.fn().mockRejectedValue({ cause: { code: '23503' } }),
    };
    const s = new InventarioService(db as never);
    await expect(
      s.eliminar('inventario_productos', 1, {}),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('todas las rutas son solo del administrador', () => {
    expect(Reflect.getMetadata('roles', InventarioController)).toEqual([
      ROLES.ADMIN,
    ]);
  });

  it('un proveedor con productos ligados no se borra (los vínculos no se archivan): 409', async () => {
    const execute = jest.fn();
    const db = {
      select: () => ({
        from: () => ({
          where: () => ({ limit: () => Promise.resolve([{ id: 1 }]) }),
        }),
      }),
      execute,
    };
    const s = new InventarioService(db as never);
    await expect(
      s.eliminar('inventario_proveedores', 1, {}),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('crearOrden: mismas reglas que el formulario', () => {
  const service = new InventarioService({} as never);

  it('sin proveedor: 400 «Elige un proveedor.»', async () => {
    await expect(
      service.crearOrden({
        items: [{ productName: 'Tomate', quantity: 1 }],
      } as never),
    ).rejects.toThrow('Elige un proveedor.');
  });

  it('sin productos: 400 «Añade al menos un producto.»', async () => {
    await expect(
      service.crearOrden({ supplierId: 1, items: [] }),
    ).rejects.toThrow('Añade al menos un producto.');
  });
});

/**
 * BD simulada: cada consulta resuelve el siguiente resultado de la cola; `set` y `values` quedan
 * anotados (en orden) para comprobar qué se escribió.
 */
function bd(resultados: unknown[]) {
  const cola = [...resultados];
  const escrito: { tipo: 'set' | 'values'; datos: Record<string, unknown> }[] =
    [];
  const cadena = () => {
    const c = {} as Record<string, jest.Mock> & PromiseLike<unknown>;
    for (const m of ['from', 'where', 'returning', 'orderBy', 'for'])
      c[m] = jest.fn(() => c);
    for (const tipo of ['set', 'values'] as const)
      c[tipo] = jest.fn((datos: Record<string, unknown>) => {
        escrito.push({ tipo, datos });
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
  return { service: new InventarioService(db as never), escrito, cola };
}

describe('recibir una orden de compra suma al inventario (y queda en el historial)', () => {
  const PRODUCTOS = [
    { id: 7, name: 'Rib Eye', unit: 'kg' },
    { id: 8, name: 'Jalapeño', unit: 'kg' },
  ];
  const orden = (items: unknown[]) => ({
    id: 3,
    folio: 'OC-00003',
    status: 'recibida',
    items,
  });

  it('suma lo comprado, deja el costo de la compra y anota la entrada con el folio', async () => {
    const { service, escrito } = bd([
      [{ status: 'en_camino' }],
      [
        orden([
          {
            productId: 7,
            productName: 'Rib Eye',
            quantity: 3,
            unit: 'kg',
            unitCost: 720,
          },
          // Orden antigua, sin id: se reconoce por nombre (sin distinguir mayúsculas ni espacios).
          { productName: ' JALAPEÑO ', quantity: 2.5, unit: 'KG', unitCost: 0 },
        ]),
      ],
      PRODUCTOS,
      [{ stock: '5.000' }],
      [],
      [{ stock: '2.500' }],
      [],
    ]);
    await service.actualizarOrden(3, { status: 'recibida' }, 9);
    const sumas = escrito.filter((e) => e.tipo === 'set').slice(1);
    expect(sumas[0].datos).toMatchObject({ costPerUnit: '720' });
    // Costo 0 en la orden: no borra el costo vigente.
    expect(sumas[1].datos).not.toHaveProperty('costPerUnit');
    expect(
      escrito.filter((e) => e.tipo === 'values').map((e) => e.datos),
    ).toEqual([
      expect.objectContaining({
        productoId: 7,
        tipo: 'entrada',
        cantidad: '3.000',
        existencias: '5.000',
        referencia: 'OC-00003',
        usuarioId: 9,
      }),
      expect.objectContaining({
        productoId: 8,
        tipo: 'entrada',
        cantidad: '2.500',
        existencias: '2.500',
      }),
    ]);
  });

  it('un artículo que no está en el inventario detiene la recepción, sin sumar nada', async () => {
    const { service, escrito } = bd([
      [{ status: 'enviada' }],
      [orden([{ productName: 'Trufa', quantity: 1, unit: 'kg', unitCost: 5 }])],
      PRODUCTOS,
    ]);
    await expect(
      service.actualizarOrden(3, { status: 'recibida' }, 9),
    ).rejects.toThrow('«Trufa» no está en el inventario');
    expect(escrito.filter((e) => e.tipo === 'values')).toHaveLength(0);
  });

  it('con otra unidad que la del inventario no se recibe (no se mezclan kg con piezas)', async () => {
    const { service } = bd([
      [{ status: 'enviada' }],
      [
        orden([
          {
            productId: 7,
            productName: 'Rib Eye',
            quantity: 4,
            unit: 'pza',
            unitCost: 5,
          },
        ]),
      ],
      PRODUCTOS,
    ]);
    await expect(
      service.actualizarOrden(3, { status: 'recibida' }, 9),
    ).rejects.toThrow('se lleva en kg');
  });

  it('dos «recibir» a la vez: el segundo no encuentra la orden sin recibir → 409, sin sumar', async () => {
    const { service, escrito } = bd([[{ status: 'en_camino' }], []]);
    await expect(
      service.actualizarOrden(3, { status: 'recibida' }, 9),
    ).rejects.toThrow(ConflictException);
    expect(escrito.filter((e) => e.tipo === 'values')).toHaveLength(0);
  });

  it('cambiar de estado sin recibir no toca el inventario', async () => {
    const { service, cola } = bd([
      [{ status: 'borrador' }],
      [{ ...orden([]), status: 'enviada' }],
      PRODUCTOS,
    ]);
    await service.actualizarOrden(3, { status: 'enviada' }, 9);
    expect(cola).toEqual([PRODUCTOS]);
  });
});

describe('ajustes de existencias en el historial', () => {
  it('el conteo físico anota la diferencia con su motivo; sin cambio de existencias, nada', async () => {
    const { service, escrito } = bd([
      [{ stock: '10.000' }],
      [{ id: 7, stock: '7.000' }],
      [],
    ]);
    await service.ajustarExistencias(7, 7, 9, 'Se contó en la tarde');
    expect(escrito.at(-1)?.datos).toMatchObject({
      tipo: 'ajuste',
      cantidad: '-3.000',
      existencias: '7.000',
      motivo: 'Se contó en la tarde',
      usuarioId: 9,
    });

    const igual = bd([[{ stock: '7.000' }], [{ id: 7, stock: '7.000' }]]);
    await igual.service.actualizarProducto(7, { minStock: 2 }, 9);
    expect(igual.escrito.filter((e) => e.tipo === 'values')).toHaveLength(0);
  });

  it('el alta con existencias las anota como iniciales', async () => {
    const { service, escrito } = bd([[{ id: 12, stock: '4.000' }], []]);
    await service.crearProducto(
      { name: 'Cebolla', category: 'vegetales', stock: 4 },
      9,
    );
    expect(escrito.at(-1)?.datos).toMatchObject({
      productoId: 12,
      tipo: 'ajuste',
      motivo: 'Existencias iniciales',
    });
  });
});
