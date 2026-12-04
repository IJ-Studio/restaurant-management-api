import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { ROLES } from '../common/constants/roles';
import { SitioController } from './sitio.controller';
import { SitioDto } from './sitio.dto';
import { SitioService } from './sitio.service';

const imagen = (n = 1) => ({
  url: `https://res.cloudinary.com/dcb1tspbj/image/upload/v1/ElQuijote/landing/foto${n}.jpg`,
  publicId: `ElQuijote/landing/foto${n}`,
  alt: 'Comedor del restaurante',
});
const valido = {
  portada: [imagen()],
  colorRespaldo: '#2B2119',
  telefono: '+52 771 702 8172',
  whatsapp: '7717028172',
};
const errores = async (body: object) =>
  (await validate(plainToInstance(SitioDto, body))).flatMap((e) => [
    ...Object.values(e.constraints ?? {}),
    ...(e.children ?? []).flatMap((c) =>
      (c.children?.length ? c.children : [c]).flatMap((d) =>
        Object.values(d.constraints ?? {}),
      ),
    ),
  ]);

describe('SitioDto (P1.5)', () => {
  it('acepta imágenes de la nube del restaurante y teléfonos con o sin lada', async () => {
    expect(await errores(valido)).toEqual([]);
  });

  it('rechaza imágenes de terceros, más de 5 en la portada, colores y teléfonos inválidos', async () => {
    const e = await errores({
      ...valido,
      portada: [
        { ...imagen(), url: 'https://images.unsplash.com/x.jpg' },
        ...[2, 3, 4, 5, 6].map(imagen),
      ],
      colorRespaldo: 'rojo',
      telefono: '123',
    });
    expect(e).toEqual(
      expect.arrayContaining([
        'La portada admite hasta 5 imágenes.',
        'La imagen debe estar en la nube del restaurante.',
        'El color debe ser hexadecimal (#RRGGBB).',
        'Escribe un teléfono válido (10 dígitos o con lada).',
      ]),
    );
  });

  it('textos de la landing opcionales y con tope de largo', async () => {
    expect(
      await errores({ ...valido, textos: { titulo: 'Sabor con alma' } }),
    ).toEqual([]);
    expect(
      await errores({
        ...valido,
        textos: { titulo: 'x'.repeat(81), nosotros: 'y'.repeat(601) },
      }),
    ).toEqual(
      expect.arrayContaining([
        'El titular de la portada admite hasta 80 caracteres.',
        'El párrafo de «Nosotros» admite hasta 600 caracteres.',
      ]),
    );
  });
});

describe('SitioController', () => {
  it('leer es público; guardar es solo del administrador', () => {
    const r = new Reflector();
    expect(
      r.get<boolean>(
        'isPublic',
        Object.getOwnPropertyDescriptor(SitioController.prototype, 'obtener')!
          .value as () => unknown,
      ),
    ).toBe(true);
    expect(
      r.get<number[]>(
        'roles',
        Object.getOwnPropertyDescriptor(SitioController.prototype, 'guardar')!
          .value as () => unknown,
      ),
    ).toEqual([ROLES.ADMIN]);
  });
});

describe('SitioService', () => {
  function db(ajuste: unknown[], config: unknown[]) {
    const resultados = [ajuste, config];
    const select = () => ({
      from: () => ({
        where: () => ({ limit: () => Promise.resolve(resultados.shift()) }),
        limit: () => Promise.resolve(resultados.shift()),
      }),
    });
    return { select } as never;
  }

  it('sin configurar devuelve vacío con color de respaldo y los teléfonos del restaurante', async () => {
    const s = new SitioService(
      db([], [{ telefono: '+52 771 702 8172', whatsapp: null }]),
    );
    await expect(s.obtener()).resolves.toEqual({
      portada: [],
      login: null,
      registro: null,
      colorRespaldo: '#2B2119',
      textos: expect.objectContaining({
        titulo: null,
        subtitulo: null,
        nosotros: null,
        menuTitulo: null,
        visitanosEntradilla: null,
      }) as unknown,
      landing: { menu: [], galeria: [] },
      telefono: '+52 771 702 8172',
      whatsapp: null,
      direccion: null,
    });
  });

  it('mezcla lo guardado sobre los valores por defecto', async () => {
    const s = new SitioService(
      db(
        [
          {
            value: {
              portada: [imagen()],
              login: imagen(2),
              textos: { titulo: 'Hola' },
            },
          },
        ],
        [],
      ),
    );
    await expect(s.obtener()).resolves.toMatchObject({
      portada: [imagen()],
      login: imagen(2),
      registro: null,
      textos: expect.objectContaining({
        titulo: 'Hola',
        subtitulo: null,
        nosotros: null,
      }) as unknown,
      telefono: null,
    });
  });

  describe('platillos de la landing', () => {
    it('valida topes, repetidos e ids', async () => {
      expect(
        await errores({ ...valido, landing: { menu: [1, 2], galeria: [3] } }),
      ).toEqual([]);
      expect(
        await errores({
          ...valido,
          landing: {
            menu: Array.from({ length: 13 }, (_, i) => i + 1),
            galeria: [],
          },
        }),
      ).toContain('«Platos de la casa» admite hasta 12 platillos.');
      // Más de 4 ya se admite: la web los muestra en carrusel.
      expect(
        await errores({
          ...valido,
          landing: {
            menu: Array.from({ length: 12 }, (_, i) => i + 1),
            galeria: [],
          },
        }),
      ).toEqual([]);
      expect(
        await errores({ ...valido, landing: { menu: [1, 1], galeria: [] } }),
      ).toContain('Un platillo no puede repetirse.');
      expect(
        await errores({ ...valido, landing: { menu: [0], galeria: [] } }),
      ).toContain('El platillo no es válido.');
      expect(
        await errores({
          ...valido,
          landing: {
            menu: [],
            galeria: Array.from({ length: 10 }, (_, i) => i + 1),
          },
        }),
      ).toContain('La galería de «Nosotros» admite hasta 9 platillos.');
    });

    /** Base simulada: lo guardado, el restaurante y los platillos que existen. */
    function base(guardado: unknown, existentes: number[]) {
      const set = jest.fn();
      const tx = {
        insert: () => ({
          values: (v: unknown) => {
            set(v);
            return { onConflictDoUpdate: () => Promise.resolve() };
          },
        }),
        update: () => ({
          set: () => ({ returning: () => Promise.resolve([{ id: 1 }]) }),
        }),
      };
      const db = {
        select: () => ({
          from: (tabla: unknown) => ({
            where: () => {
              const lista = Promise.resolve(existentes.map((id) => ({ id })));
              return Object.assign(lista, {
                limit: () =>
                  Promise.resolve(guardado ? [{ value: guardado }] : []),
              });
            },
            limit: () => Promise.resolve([{ telefono: null, whatsapp: null }]),
            tabla,
          }),
        }),
        transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
      };
      return { s: new SitioService(db as never), set };
    }

    it('guarda la selección y la devuelve', async () => {
      const { s, set } = base(null, [5, 7, 9]);
      await s.guardar({
        ...valido,
        landing: { menu: [5, 7], galeria: [9] },
      });
      expect(
        (set.mock.calls[0] as [{ value: { landing: unknown } }])[0].value
          .landing,
      ).toEqual({
        menu: [5, 7],
        galeria: [9],
      });
    });

    it('un platillo que no existe o repetido entre secciones → 400', async () => {
      const { s } = base(null, [5]);
      await expect(
        s.guardar({
          ...valido,
          landing: { menu: [5, 99], galeria: [] },
        }),
      ).rejects.toThrow('Uno de los platillos elegidos ya no existe.');
      await expect(
        s.guardar({ ...valido, landing: { menu: [5], galeria: [5] } }),
      ).rejects.toThrow('a la vez');
    });

    it('sin el bloque landing (cliente anterior) conserva la selección guardada', async () => {
      const { s, set } = base({ landing: { menu: [3], galeria: [4] } }, []);
      await s.guardar(valido);
      expect(
        (set.mock.calls[0] as [{ value: { landing: unknown } }])[0].value
          .landing,
      ).toEqual({
        menu: [3],
        galeria: [4],
      });
    });
  });

  it('los textos de la landing se guardan como se escriben (sin pasar a mayúsculas) y con su tope por sección', async () => {
    const dto = plainToInstance(SitioDto, {
      ...valido,
      textos: {
        menuTitulo: '  Platos   de la casa ',
        pedirEntradilla: 'Pide en tu mesa',
      },
    });
    expect(dto.textos).toMatchObject({
      menuTitulo: 'Platos de la casa',
      pedirEntradilla: 'Pide en tu mesa',
    });
    expect(
      await errores({
        ...valido,
        textos: { reservasEntradilla: 'z'.repeat(201) },
      }),
    ).toContain('La entradilla de reservas admite hasta 200 caracteres.');
  });
});
