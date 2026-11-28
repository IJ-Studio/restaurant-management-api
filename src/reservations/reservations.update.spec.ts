import {
  BadRequestException,
  ConflictException,
  ValidationPipe,
} from '@nestjs/common';

import { createGlobalValidationPipe } from '../common/config/validation.config';
import { CreateReservationDto } from './dto/create-reservation.dto';
import { ListReservationsQueryDto } from './dto/list-reservations-query.dto';
import { UpdateReservationDto } from './dto/update-reservation.dto';
import { ReservationsService } from './reservations.service';

/**
 * PATCH /reservations/:id con la base simulada (la matriz completa contra la base real está en
 * src/integracion/reservaciones.int-spec.ts): G-01 revalida, G-02 transiciones, G-03 bloqueo, G-10.
 */
function setup(actual: Record<string, unknown>, mesas: unknown[] = []) {
  const set = jest.fn().mockReturnValue({
    where: () => ({ returning: () => Promise.resolve([{ id: 'r1' }]) }),
  });
  const execute = jest.fn();
  const consulta = (filas: unknown[]) => {
    const p = Promise.resolve(filas) as Promise<unknown[]> &
      Record<string, unknown>;
    p.from = () => p;
    p.leftJoin = () => p;
    p.where = () => p;
    p.orderBy = () => p;
    p.limit = () => p;
    return p;
  };
  // 1.ª consulta: la reserva; después: mesas y reservas que se cruzan.
  const respuestas = [[actual], mesas, []];
  const select = jest.fn(() => consulta(respuestas.shift() ?? []));
  const tx = { update: () => ({ set }), execute, select };
  const db = {
    select,
    transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  };
  const validarReserva = jest.fn().mockResolvedValue(undefined);
  const service = new ReservationsService(
    db as never,
    { validarReserva } as never,
  );
  jest.spyOn(service, 'getRestaurantConfig').mockResolvedValue({
    duracionReservaDefault: 90,
    zonaHoraria: 'America/Mexico_City',
  } as never);
  return { service, set, execute, validarReserva };
}

const manana = () => new Date(Date.now() + 86_400_000).toISOString();
const reserva = (estatus: string, fechaHora = manana()) => ({
  id: 'r1',
  estatus,
  fechaHora,
  numComensales: 2,
  mesaId: 1,
  duracionMin: 90,
});

describe('PATCH /reservations/:id: transiciones (G-02)', () => {
  it.each(['cancelada', 'completada', 'no_show'])(
    '%s es final: 409 y no escribe',
    async (estatus) => {
      const { service, set } = setup(reserva(estatus));
      await expect(
        service.update('r1', { estatus: 'confirmada' }, 1),
      ).rejects.toThrow(
        new ConflictException('Esa reserva ya no se puede modificar.'),
      );
      expect(set).not.toHaveBeenCalled();
    },
  );

  it('pendiente → completada se salta la confirmación: 409', async () => {
    const { service, set } = setup(reserva('pendiente'));
    await expect(
      service.update('r1', { estatus: 'completada' }, 1),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(set).not.toHaveBeenCalled();
  });

  it('no_show antes de la hora: 400', async () => {
    const { service, set } = setup(reserva('confirmada'));
    await expect(
      service.update('r1', { estatus: 'no_show' }, 1),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(set).not.toHaveBeenCalled();
  });

  it('no_show después de la hora marca la columna no_show (G-10)', async () => {
    const pasada = new Date(Date.now() - 3_600_000).toISOString();
    const { service, set } = setup(reserva('confirmada', pasada));
    await service.update('r1', { estatus: 'no_show' }, 1);
    expect((set.mock.calls[0] as [Record<string, unknown>])[0]).toMatchObject({
      estatus: 'no_show',
      noShow: true,
    });
  });

  it.each([
    ['pendiente', 'confirmada'],
    ['confirmada', 'completada'],
    ['confirmada', 'cancelada'],
  ])('%s → %s se permite', async (desde, hacia) => {
    const { service, set } = setup(reserva(desde));
    await service.update(
      'r1',
      { estatus: hacia, motivoCancelacion: 'Llamó el cliente' },
      1,
    );
    expect(set).toHaveBeenCalledTimes(1);
  });
});

describe('PATCH /reservations/:id: fecha, mesa y comensales (G-01, G-03)', () => {
  const mesas = [
    { id: 1, numero: 'A01', capacidad: 2 },
    { id: 2, numero: 'A02', capacidad: 6 },
  ];

  it('cambiar la fecha pasa por las reglas de creación y toma el bloqueo', async () => {
    const { service, validarReserva, execute } = setup(
      reserva('confirmada'),
      mesas,
    );
    const nueva = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await service.update('r1', { fechaHora: nueva }, 1);
    expect(validarReserva).toHaveBeenCalledWith(new Date(nueva), 2);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('más comensales que su mesa: 400 y no escribe', async () => {
    const { service, set } = setup(reserva('confirmada'), mesas);
    await expect(
      service.update('r1', { numComensales: 4 }, 1),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(set).not.toHaveBeenCalled();
  });

  it('a una mesa que no existe o está desactivada: 400', async () => {
    const { service, set } = setup(reserva('confirmada'), mesas);
    await expect(service.update('r1', { mesaId: 99 }, 1)).rejects.toThrow(
      'Esa mesa no existe.',
    );
    expect(set).not.toHaveBeenCalled();
  });

  it('solo cambiar notas no toma el bloqueo ni revalida', async () => {
    const { service, validarReserva, execute, set } = setup(
      reserva('confirmada'),
    );
    await service.update('r1', { notas: 'Silla para bebé' }, 1);
    expect(validarReserva).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledTimes(1);
  });
});

describe('DTO de reservaciones (G-04, G-06, canal y listado)', () => {
  // El pipe global de main.ts (lista blanca y campos de más → 400).
  const pipe: ValidationPipe = createGlobalValidationPipe();
  const falla = (valor: object, metatype: new () => object, tipo = 'body') =>
    expect(
      pipe.transform(valor, { type: tipo as 'body', metatype }),
    ).rejects.toBeInstanceOf(BadRequestException);

  it.each([
    [{ mesaId: 0 }],
    [{ mesaId: -1 }],
    [{ numComensales: 51 }],
    [{ fechaHora: '2026-02-30T14:00:00' }],
    [{ motivoCancelacion: 'no' }],
    [{ motivoCancelacion: 'a'.repeat(301) }],
  ])('update %j → 400', async (cuerpo) => {
    await falla(cuerpo, UpdateReservationDto);
  });

  it('crear: canal fuera de la lista o mesa 0 → 400', async () => {
    const base = {
      clienteNombre: 'Ana Ruiz',
      clienteTelefono: '4771234567',
      clienteEmail: 'ana@ejemplo.mx',
      fechaHora: '2026-12-20T14:00:00',
      numComensales: 2,
    };
    await falla({ ...base, canal: 'admin' }, CreateReservationDto);
    // H-12: la columna cliente_email es varchar(150).
    await falla(
      { ...base, clienteEmail: `${'a'.repeat(140)}@ejemplo.mx` },
      CreateReservationDto,
    );
    await falla({ ...base, mesaId: 0 }, CreateReservationDto);
    await falla(
      { ...base, clienteTelefono: '0000000000' },
      CreateReservationDto,
    );
  });

  it.each([
    [{ fechaDesde: 'ayer' }],
    [{ estatus: 'borrada' }],
    [{ page: '-1' }],
    [{ limit: '100000' }],
  ])('listado %j → 400', async (q) => {
    await falla(q, ListReservationsQueryDto, 'query');
  });

  it('listado con los filtros de web y móvil → pasa', async () => {
    await expect(
      pipe.transform(
        { fechaDesde: new Date().toISOString(), estatus: 'pendiente' },
        { type: 'query', metatype: ListReservationsQueryDto },
      ),
    ).resolves.toBeDefined();
  });
});
