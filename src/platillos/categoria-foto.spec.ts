import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ActualizarCategoriaDto } from './dto/categoria.dto';
import { PlatillosService } from './platillos.service';

const ok = async (cuerpo: unknown) =>
  (await validate(plainToInstance(ActualizarCategoriaDto, cuerpo))).length;

describe('Foto de la categoría (PATCH /platillos/categorias/:id)', () => {
  it('acepta una imagen de la nube de la casa y null para quitarla', async () => {
    expect(
      await ok({
        imagen_url:
          'https://res.cloudinary.com/dcb1tspbj/image/upload/v1/ElQuijote/categorias/a.jpg',
      }),
    ).toBe(0);
    expect(await ok({ imagen_url: null })).toBe(0);
  });

  it('rechaza otro servidor, http, texto suelto o un body vacío', async () => {
    expect(
      await ok({ imagen_url: 'https://evil.example.com/a.jpg' }),
    ).toBeGreaterThan(0);
    expect(
      await ok({ imagen_url: 'http://res.cloudinary.com/dcb1tspbj/a.jpg' }),
    ).toBeGreaterThan(0);
    expect(await ok({ imagen_url: 'no-es-url' })).toBeGreaterThan(0);
    expect(await ok({})).toBeGreaterThan(0);
  });

  function setup(filas: { id: number }[]) {
    const returning = jest.fn().mockResolvedValue(filas);
    const where = jest.fn().mockReturnValue({ returning });
    const set = jest.fn().mockReturnValue({ where });
    const db = { update: jest.fn().mockReturnValue({ set }) };
    return { service: new PlatillosService(db as never), set };
  }

  it('guarda la URL en imagen_url de la categoría', async () => {
    const { service, set } = setup([{ id: 4 }]);
    const url =
      'https://res.cloudinary.com/dcb1tspbj/image/upload/v1/ElQuijote/categorias/a.jpg';
    await expect(
      service.actualizarCategoria(4, { imagen_url: url }),
    ).resolves.toEqual({ success: true });
    expect(set).toHaveBeenCalledWith({ imagenUrl: url });
  });

  it('con null quita la foto', async () => {
    const { service, set } = setup([{ id: 4 }]);
    await service.actualizarCategoria(4, { imagen_url: null });
    expect(set).toHaveBeenCalledWith({ imagenUrl: null });
  });

  it('404 si la categoría no existe', async () => {
    const { service } = setup([]);
    await expect(
      service.actualizarCategoria(99, { imagen_url: null }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
