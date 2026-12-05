import { ConflictException, NotFoundException } from '@nestjs/common';

import {
  MENSAJE_FUERA_DE_PLAZO,
  ReservationsService,
} from './reservations.service';

/** Reservas propias del cliente, con la base simulada: dueño, estado y las 2 h de anticipación. */
function setup(filas: unknown[]) {
  const set = jest.fn().mockReturnValue({
    where: () => ({ returning: () => Promise.resolve(filas) }),
  });
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({ limit: () => Promise.resolve(filas) }),
      }),
    }),
    update: () => ({ set }),
  };
  const service = new ReservationsService(db as never, {} as never);
  return { service, set };
}

const enMinutos = (min: number) =>
  new Date(Date.now() + min * 60_000).toISOString();
const reserva = (fechaHora: string, estatus = 'confirmada') => ({
  id: 'r1',
  userId: 5,
  estatus,
  fechaHora,
  numComensales: 2,
  mesaId: 1,
});

describe('Reservas propias del cliente', () => {
  it('con más de 2 h cancela y deja quién y por qué', async () => {
    const { service, set } = setup([reserva(enMinutos(180))]);
    await service.cancelMine('r1', 5, {});
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        estatus: 'cancelada',
        canceladoPor: 5,
        motivoCancelacion: 'Cancelada por el cliente',
      }),
    );
  });

  it('con menos de 2 h no deja cancelar ni editar', async () => {
    const { service, set } = setup([reserva(enMinutos(90))]);
    const error = new ConflictException(MENSAJE_FUERA_DE_PLAZO);
    await expect(service.cancelMine('r1', 5, {})).rejects.toThrow(error);
    await expect(
      service.updateMine('r1', 5, { numComensales: 4 }),
    ).rejects.toThrow(error);
    expect(set).not.toHaveBeenCalled();
  });

  it('una reserva cerrada ya no cambia', async () => {
    const { service, set } = setup([reserva(enMinutos(600), 'cancelada')]);
    await expect(service.cancelMine('r1', 5, {})).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(set).not.toHaveBeenCalled();
  });

  it('ajena o inexistente: 404 sin escribir', async () => {
    const { service, set } = setup([]);
    await expect(service.cancelMine('r1', 9, {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(set).not.toHaveBeenCalled();
  });
});
