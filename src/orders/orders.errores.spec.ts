import { InternalServerErrorException } from '@nestjs/common';

import { errorSinDetalle } from './orders.service';

describe('errores internos de pedidos', () => {
  it('un fallo sin código de Postgres → 500 genérico, sin la consulta ni sus parámetros', () => {
    const e = errorSinDetalle(
      new Error(
        'Failed query: insert into ordenes … params: ANA RUIZ,+524771234567',
      ),
      'No se pudo procesar el pedido. Intenta de nuevo.',
    );
    expect(e).toBeInstanceOf(InternalServerErrorException);
    expect((e as Error).message).toBe(
      'No se pudo procesar el pedido. Intenta de nuevo.',
    );
  });

  it('un error de Postgres con código pasa tal cual para que el filtro lo traduzca (409, 422, 400)', () => {
    const pg = Object.assign(new Error('duplicate key'), { code: '23505' });
    expect(errorSinDetalle(pg, 'x')).toBe(pg);
  });
});
