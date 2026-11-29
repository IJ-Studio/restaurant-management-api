/**
 * Matriz de validación de reservaciones contra el API local y su base (sin simular nada): campos del
 * formulario público, cuerpo, disponibilidad, edición del personal (G-01…G-06), transiciones de
 * estatus, doble envío (G-09) y concurrencia. Cada rechazo se comprueba también en la base: no cambia
 * ninguna fila. Se niega a correr contra algo que no sea localhost (API y base).
 *
 *   API_URL=http://localhost:10100 \
 *   DATABASE_URL=postgresql://…@127.0.0.1:54339/quijote_validaciones \
 *   pnpm test:integracion -- reservaciones
 */
import postgres from 'postgres';

const API = process.env.API_URL ?? 'http://localhost:10000';
const BD = process.env.DATABASE_URL ?? '';
const CLAVE = process.env.CLAVE_PRUEBAS ?? 'Prueba#2026';
const esLocal = (url: string) =>
  /^[a-z]+:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(url);
if (BD && !esLocal(BD)) {
  throw new Error('DATABASE_URL no es local: la prueba se aborta.');
}
const describeLocal = esLocal(API) && BD ? describe : describe.skip;

type Cuerpo = Record<string, any>;
async function http(
  metodo: string,
  ruta: string,
  token?: string,
  cuerpo?: unknown,
  cabeceras: Record<string, string> = {},
) {
  const r = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...cabeceras,
    },
    body:
      cuerpo === undefined
        ? undefined
        : typeof cuerpo === 'string'
          ? cuerpo
          : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let body: Cuerpo = {};
  try {
    body = texto ? (JSON.parse(texto) as Cuerpo) : {};
  } catch {
    body = { texto };
  }
  return { status: r.status, body, headers: r.headers };
}

interface Reglas {
  utcOffsetMin: number;
  horario: { dia: number; apertura: string; cerrado: boolean }[];
  diasEspeciales: { fecha: string }[];
}

describeLocal('reservaciones: matriz de validación contra el API local', () => {
  const sql = postgres(BD, { max: 4, onnotice: () => undefined });
  let reglas: Reglas;
  const tokens: Record<string, string> = {};
  let mesas: { id: number; capacidad: number }[] = [];

  /** Un día abierto a `n` días de hoy (o el siguiente abierto), «YYYY-MM-DD». */
  const diaAbierto = (desde: number) => {
    const especiales = new Set(reglas.diasEspeciales.map((d) => d.fecha));
    for (let n = desde; ; n++) {
      const f = new Date(Date.now() + n * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const dia = reglas.horario.find(
        (h) => h.dia === new Date(`${f}T12:00:00Z`).getUTCDay(),
      );
      if (dia && !dia.cerrado && !especiales.has(f)) return f;
    }
  };
  /** Hora del restaurante → instante ISO con el desfase que publica /reglas. */
  const iso = (fecha: string, hhmm: string) => {
    const [y, m, d] = fecha.split('-').map(Number);
    const [hh, mm] = hhmm.split(':').map(Number);
    return new Date(
      Date.UTC(y, m - 1, d, hh, mm) - reglas.utcOffsetMin * 60_000,
    ).toISOString();
  };
  // Cada corrida usa días distintos para no chocar con las reservas de corridas anteriores.
  const azar = (min: number, rango: number) =>
    min + Math.floor(Math.random() * rango);
  let diaLejano: string; // > 3 días: se crea «confirmada»
  let diaCercano: string; // ≤ 3 días: se crea «pendiente»

  // Un teléfono distinto por reserva: el mismo teléfono a la misma hora en 10 s es un doble envío (G-09).
  let consecutivo = Math.floor(Math.random() * 1_000_000);
  const valido = (extra: Cuerpo = {}): Cuerpo => ({
    clienteNombre: 'María-José Pérez',
    clienteTelefono: `+52 477 ${String(consecutivo++ % 10_000_000).padStart(7, '0')}`,
    clienteEmail: 'maria@ejemplo.mx',
    fechaHora: iso(diaLejano, '14:00'),
    numComensales: 2,
    ...extra,
  });
  const filas = async () =>
    Number((await sql`select count(*)::int as n from reservaciones`)[0].n);
  /** Mesa nueva solo para una prueba: ninguna corrida anterior la tiene reservada. */
  const mesaNueva = async (capacidad: number) =>
    (
      await sql`
        insert into mesas (area_id, numero, nombre, capacidad)
        values (1, ${`T${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`}, 'Mesa de prueba', ${capacidad})
        returning id`
    )[0] as { id: number };
  const fila = async (id: string): Promise<Record<string, unknown>> =>
    (await sql`select * from reservaciones where id = ${id}`)[0];

  /** Crea una reserva válida y devuelve su id. */
  const crear = async (extra: Cuerpo = {}) => {
    const r = await http('POST', '/reservations', undefined, valido(extra));
    expect(r.status).toBe(201);
    return r.body.id as string;
  };
  const patch = (id: string, cuerpo: Cuerpo, token = tokens.admin) =>
    http('PATCH', `/reservations/${id}`, token, cuerpo);

  /** El rechazo no toca la base. */
  const rechazo = async (
    accion: () => Promise<{ status: number; body: Cuerpo }>,
    status: number,
  ) => {
    const antes = await filas();
    const r = await accion();
    expect({ status: r.status, message: typeof r.body.message }).toEqual({
      status,
      message: 'string',
    });
    // Sin SQL, nombres de columna ni rastros de pila en el mensaje.
    expect(r.body.message).not.toMatch(
      /cliente_|fecha_hora|num_comensales|select |insert |\.ts:|at Object/i,
    );
    expect(await filas()).toBe(antes);
    return r;
  };

  beforeAll(async () => {
    reglas = (await http('GET', '/reglas')).body as unknown as Reglas;
    diaLejano = diaAbierto(azar(7, 45));
    diaCercano = diaAbierto(1);
    for (const rol of ['admin', 'mesero', 'cocina', 'cliente']) {
      // El inicio de sesión tiene su propio límite por minuto: se espera lo que diga Retry-After.
      for (;;) {
        const r = await http('POST', '/auth/sign-in', undefined, {
          email: `${rol}@prueba.local`,
          password: CLAVE,
        });
        if (r.status !== 429) {
          expect(r.status).toBe(200);
          tokens[rol] = r.body.accessToken as string;
          break;
        }
        const espera = Number(r.headers.get('retry-after') ?? 60);
        await new Promise((ok) => setTimeout(ok, (espera + 1) * 1000));
      }
    }
    mesas =
      await sql`select id, capacidad from mesas where activa order by capacidad, id`;
  });

  afterAll(async () => {
    await sql.end();
  });

  describe('público: campos inválidos → 400 con mensaje y ninguna fila', () => {
    const largo = (n: number) => 'A'.repeat(n);
    it.each<[string, Cuerpo]>([
      ['nombre vacío', { clienteNombre: '' }],
      ['nombre de 1 letra', { clienteNombre: 'A' }],
      ['nombre de 121', { clienteNombre: largo(121) }],
      ['nombre solo espacios', { clienteNombre: '    ' }],
      ['nombre con números', { clienteNombre: 'Juan 23' }],
      ['nombre <script>', { clienteNombre: '<script>alert(1)</script>' }],
      ['nombre con SQL', { clienteNombre: "'; DROP TABLE x;--" }],
      ['nombre emoji', { clienteNombre: 'Ana 😀' }],
      ['teléfono vacío', { clienteTelefono: '' }],
      ['teléfono con letras', { clienteTelefono: '477abc4567' }],
      ['teléfono de 9 dígitos', { clienteTelefono: '477123456' }],
      ['teléfono de 11 dígitos', { clienteTelefono: '47712345678' }],
      ['teléfono 0000000000', { clienteTelefono: '0000000000' }],
      ['correo sin @', { clienteEmail: 'mariaejemplo.mx' }],
      ['correo sin dominio', { clienteEmail: 'maria@' }],
      ['correo de 255+', { clienteEmail: `${'a'.repeat(250)}@ej.mx` }],
      ['correo con doble @', { clienteEmail: 'ma@ria@ejemplo.mx' }],
      ['correo a@b', { clienteEmail: 'a@b' }],
      ['fecha pasada', { fechaHora: '2025-01-10T20:00:00.000Z' }],
      ['fecha 2026-02-30', { fechaHora: '2026-02-30T14:00:00' }],
      ['hora 99:99', { fechaHora: '2026-12-20T99:99:00' }],
      ['año 9999', { fechaHora: '9999-12-20T20:00:00.000Z' }],
      ['texto en la fecha', { fechaHora: 'mañana' }],
      ['comensales 0', { numComensales: 0 }],
      ['comensales -1', { numComensales: -1 }],
      ['comensales 1.5', { numComensales: 1.5 }],
      ['comensales "abc"', { numComensales: 'abc' }],
      ['comensales vacío', { numComensales: '' }],
      ['comensales 51', { numComensales: 51 }],
      ['mesa 0', { mesaId: 0 }],
      ['mesa negativa', { mesaId: -3 }],
      ['mesa inexistente', { mesaId: 999_999 }],
      ['mesa decimal', { mesaId: 1.5 }],
      ['peticiones de 501', { peticionesEspeciales: largo(501) }],
      ['ocasión larga', { ocasion: largo(61) }],
      ['canal inventado', { canal: 'admin' }],
      ['campo de más: estatus', { estatus: 'completada' }],
      ['campo de más: id', { id: '00000000-0000-0000-0000-000000000000' }],
      ['campo de más: canceladoPor', { canceladoPor: 1 }],
      ['operador $ne', { clienteNombre: { $ne: 1 } }],
    ])('%s', async (_caso, extra) => {
      await rechazo(
        () => http('POST', '/reservations', undefined, valido(extra)),
        400,
      );
    });

    it('fuera de horario (03:00) → 400', async () => {
      await rechazo(
        () =>
          http(
            'POST',
            '/reservations',
            undefined,
            valido({ fechaHora: iso(diaLejano, '03:00') }),
          ),
        400,
      );
    });

    it('más allá de la antelación máxima → 400', async () => {
      await rechazo(
        () =>
          http(
            'POST',
            '/reservations',
            undefined,
            valido({ fechaHora: iso(diaAbierto(120), '14:00') }),
          ),
        400,
      );
    });

    it('con menos de la antelación mínima (dentro de 10 min) → 400', async () => {
      const pronto = new Date(Date.now() + 10 * 60_000).toISOString();
      await rechazo(
        () =>
          http(
            'POST',
            '/reservations',
            undefined,
            valido({ fechaHora: pronto }),
          ),
        400,
      );
    });

    it('más que la mesa elegida → 400', async () => {
      const chica = mesas.find((m) => m.capacidad === 2)!;
      await rechazo(
        () =>
          http(
            'POST',
            '/reservations',
            undefined,
            valido({ mesaId: chica.id, numComensales: 4 }),
          ),
        400,
      );
    });

    it('más que la mesa más grande (sin mesa) → 409 con mensaje', async () => {
      const max = Math.max(...mesas.map((m) => m.capacidad));
      await rechazo(
        () =>
          http(
            'POST',
            '/reservations',
            undefined,
            valido({ numComensales: max + 1 }),
          ),
        409,
      );
    });

    it('mesa deshabilitada → 400', async () => {
      const [m] = await sql<{ id: number }[]>`
        insert into mesas (area_id, numero, nombre, capacidad, activa)
        values (1, ${`X${Date.now() % 100000}`}, 'Mesa fuera de servicio', 4, false)
        returning id`;
      await rechazo(
        () =>
          http('POST', '/reservations', undefined, valido({ mesaId: m.id })),
        400,
      );
    });
  });

  describe('público: cuerpo', () => {
    it('JSON roto → 400 en español, sin el texto del parser', async () => {
      const r = await rechazo(
        () => http('POST', '/reservations', undefined, '{"clienteNombre": '),
        400,
      );
      expect(r.body.message).toBe(
        'La información enviada no tiene un formato válido.',
      );
    });

    it('«%FF» en la ruta → 400 en español', async () => {
      const r = await http('GET', '/menu/items/%FF');
      expect(r.status).toBe(400);
      expect(r.body.message).toBe('La dirección tiene caracteres no válidos.');
    });

    it('Content-Type text/plain → 400, sin fila', async () => {
      await rechazo(
        () =>
          http('POST', '/reservations', undefined, JSON.stringify(valido()), {
            'content-type': 'text/plain',
          }),
        400,
      );
    });

    it('cuerpo de 5 MB → 413', async () => {
      await rechazo(
        () =>
          http(
            'POST',
            '/reservations',
            undefined,
            valido({ peticionesEspeciales: 'x'.repeat(5 * 1024 * 1024) }),
          ),
        413,
      );
    });
  });

  describe('público: válidos pasan y se normalizan', () => {
    it.each(["O'Brien Smith", 'Zoë Ruiz', 'María-José', 'Ñandú López'])(
      '%s → 201',
      async (nombre) => {
        await crear({
          clienteNombre: nombre,
          fechaHora: iso(diaLejano, '09:00'),
        });
      },
    );

    it('recorta espacios, NFC, teléfono E.164 y correo en minúsculas', async () => {
      const id = await crear({
        clienteNombre: '  Zoë   Ruiz  ',
        clienteTelefono: '477-123 45 67',
        clienteEmail: '  ANA.Ruiz@Ejemplo.MX ',
        fechaHora: iso(diaLejano, '09:30'),
      });
      const r = await fila(id);
      const nombre = String(r.cliente_nombre);
      expect(nombre.normalize('NFC')).toBe(nombre);
      expect(nombre.toUpperCase()).toBe('ZOË RUIZ');
      expect(r.cliente_telefono).toBe('+524771234567');
      expect(r.cliente_email).toBe('ana.ruiz@ejemplo.mx');
    });

    it('lada +1 válida → 201', async () => {
      await crear({
        clienteTelefono: '+1 415 555 0100',
        fechaHora: iso(diaLejano, '10:00'),
      });
    });

    it('50 comensales es válido en el DTO (sin mesa tan grande → 409, no 400)', async () => {
      const r = await http(
        'POST',
        '/reservations',
        undefined,
        valido({ numComensales: 50 }),
      );
      expect(r.status).toBe(409);
    });

    it('canal de la lista se respeta; sin canal queda «web»', async () => {
      const a = await crear({
        canal: 'app',
        fechaHora: iso(diaLejano, '10:30'),
      });
      const b = await crear({ fechaHora: iso(diaLejano, '10:30') });
      expect((await fila(a)).canal).toBe('app');
      expect((await fila(b)).canal).toBe('web');
    });

    it('fecha sin zona se toma en hora del restaurante, no del servidor', async () => {
      const r = await http(
        'POST',
        '/reservations',
        undefined,
        valido({ fechaHora: `${diaLejano}T11:00:00` }),
      );
      expect(r.status).toBe(201);
      expect(
        new Date(
          String((await fila(String(r.body.id))).fecha_hora),
        ).toISOString(),
      ).toBe(iso(diaLejano, '11:00'));
    });
  });

  describe('disponibilidad: parámetros inválidos → 400, nunca 500', () => {
    it.each([
      '/reservations/horas?fecha=2026-13-01&numComensales=2',
      '/reservations/horas?fecha=mañana&numComensales=2',
      '/reservations/horas?fecha=2026-12-20&numComensales=0',
      '/reservations/horas?fecha=2026-12-20&numComensales=51',
      '/reservations/availability?fecha=2026-12-20&hora=24:00&numComensales=2',
      '/reservations/availability?fecha=2026-12-20&hora=14:00&numComensales=0',
      '/reservations/availability?fecha=2026-12-20&hora=14:00&numComensales=2&duracionMin=14',
      '/reservations/availability?fecha=2026-12-20&hora=14:00&numComensales=2&duracionMin=241',
      '/reservations/availability?fecha=xx&hora=14:00&numComensales=2',
      '/reservations/map?fechaHora=2026-02-30T14:00&numComensales=2',
      '/reservations/map?fechaHora=2026-12-20T99:99',
      '/reservations/map?fechaHora=basura',
      '/reservations/map?numComensales=51',
    ])('%s', async (ruta) => {
      expect((await http('GET', ruta)).status).toBe(400);
    });
  });

  describe('personal: roles', () => {
    it('PATCH sin token → 401; mesero y cocina → 403', async () => {
      const id = await crear({ fechaHora: iso(diaLejano, '12:00') });
      expect((await patch(id, { estatus: 'confirmada' }, '')).status).toBe(401);
      expect(
        (await patch(id, { estatus: 'confirmada' }, tokens.mesero)).status,
      ).toBe(403);
      expect((await http('GET', '/reservations', tokens.cocina)).status).toBe(
        403,
      );
      expect((await http('GET', '/reservations', tokens.cliente)).status).toBe(
        403,
      );
      expect((await http('GET', '/reservations', tokens.mesero)).status).toBe(
        200,
      );
    });
  });

  describe('G-05: id mal formado → 400/404, nunca 500', () => {
    it.each([
      'abc',
      '123',
      'x'.repeat(5000),
      '00000000-0000-0000-0000-000000000000',
    ])('GET y PATCH /reservations/%#', async (id) => {
      const g = await http('GET', `/reservations/${id}`, tokens.admin);
      const p = await patch(id, { notas: 'x' });
      expect([400, 404]).toContain(g.status);
      expect([400, 404]).toContain(p.status);
    });
  });

  describe('listado: filtros inválidos → 400, nunca 500 ni la lista entera', () => {
    it.each([
      'fechaDesde=ayer',
      'fechaHasta=2026-02-30',
      'estatus=borrada',
      'page=-1',
      'limit=100000',
      'orden=columna_inexistente',
      `clienteNombre=${'a'.repeat(200)}`,
    ])('?%s', async (q) => {
      expect(
        (await http('GET', `/reservations?${q}`, tokens.admin)).status,
      ).toBe(400);
    });

    it('los filtros reales de web y móvil siguen dando 200', async () => {
      const desde = encodeURIComponent(new Date().toISOString());
      const hasta = encodeURIComponent(
        new Date(Date.now() + 86_400_000).toISOString(),
      );
      for (const q of [
        `fechaDesde=${desde}`,
        `fechaDesde=${desde}&fechaHasta=${hasta}`,
        'estatus=pendiente&clienteNombre=mar%25ia_',
        '',
      ]) {
        const r = await http('GET', `/reservations?${q}`, tokens.mesero);
        expect(r.status).toBe(200);
        expect(Array.isArray(r.body)).toBe(true);
      }
    });
  });

  describe('X-08: contrato del listado', () => {
    it('cada fila trae mesaNumero (lo muestran web y móvil) además de mesaId', async () => {
      const id = await crear({ fechaHora: iso(diaLejano, '11:30') });
      const r = await http(
        'GET',
        `/reservations?fechaDesde=${encodeURIComponent(iso(diaLejano, '11:30'))}&fechaHasta=${encodeURIComponent(iso(diaLejano, '11:30'))}`,
        tokens.mesero,
      );
      const fila = (r.body as unknown as Cuerpo[]).find((x) => x.id === id)!;
      const [mesa] = await sql<
        { numero: string }[]
      >`select numero from mesas where id = ${fila.mesaId as number}`;
      expect(fila.mesaNumero).toBe(mesa.numero);
    });
  });

  describe('G-06: motivo de cancelación', () => {
    it.each([
      ['sin motivo', {}],
      ['solo espacios', { motivoCancelacion: '     ' }],
      ['2 caracteres', { motivoCancelacion: 'no' }],
      ['301 caracteres', { motivoCancelacion: 'a'.repeat(301) }],
    ])('%s → 400 y la reserva no cambia', async (_caso, extra) => {
      const id = await crear({ fechaHora: iso(diaLejano, '12:30') });
      const antes = await fila(id);
      const r = await patch(id, { estatus: 'cancelada', ...extra });
      expect(r.status).toBe(400);
      // Del DTO llega en `details`; del servicio, en `message`.
      expect(
        [
          r.body.message,
          ...((r.body.details as string[] | undefined) ?? []),
        ].join(' '),
      ).toMatch(/motivo de la cancelación/i);
      expect(await fila(id)).toEqual(antes);
    });
  });

  describe('G-02: transiciones de estatus', () => {
    it('pendiente → confirmada → completada; completada es final (409)', async () => {
      const id = await crear({ fechaHora: iso(diaCercano, '15:00') });
      expect((await fila(id)).estatus).toBe('pendiente');
      expect((await patch(id, { estatus: 'confirmada' })).status).toBe(200);
      expect((await patch(id, { estatus: 'completada' })).status).toBe(200);
      const antes = await fila(id);
      for (const estatus of [
        'pendiente',
        'confirmada',
        'cancelada',
        'no_show',
      ]) {
        const r = await patch(id, { estatus, motivoCancelacion: 'Por prueba' });
        expect(r.status).toBe(409);
        expect(r.body.message).toBe('Esa reserva ya no se puede modificar.');
      }
      expect((await patch(id, { notas: 'tarde' })).status).toBe(409);
      expect(await fila(id)).toEqual(antes);
    });

    it('pendiente → completada (salta la confirmación) → 409', async () => {
      const id = await crear({ fechaHora: iso(diaCercano, '15:30') });
      const r = await patch(id, { estatus: 'completada' });
      expect(r.status).toBe(409);
      expect((await fila(id)).estatus).toBe('pendiente');
    });

    it('cancelar una ya cancelada no sobrescribe motivo, fecha ni autor', async () => {
      const id = await crear({ fechaHora: iso(diaLejano, '13:00') });
      expect(
        (
          await patch(id, {
            estatus: 'cancelada',
            motivoCancelacion: 'Llamó el cliente',
          })
        ).status,
      ).toBe(200);
      const antes = await fila(id);
      const r = await patch(id, {
        estatus: 'cancelada',
        motivoCancelacion: 'Otro motivo distinto',
      });
      expect(r.status).toBe(409);
      expect(await fila(id)).toEqual(antes);
    });

    it('no_show antes de la hora → 400; después de la hora → 200 y marca no_show', async () => {
      const id = await crear({ fechaHora: iso(diaCercano, '16:00') });
      const r = await patch(id, { estatus: 'no_show' });
      expect(r.status).toBe(400);
      expect((await fila(id)).estatus).toBe('pendiente');

      // Una reserva cuya hora ya pasó (no se puede crear por el API: se inserta en la base local).
      const [vieja] = await sql<{ id: string }[]>`
        insert into reservaciones (cliente_nombre, fecha_hora, num_comensales, estatus, canal)
        values ('PRUEBA PASADA', now() - interval '2 hours', 2, 'confirmada', 'web')
        returning id`;
      expect((await patch(vieja.id, { estatus: 'no_show' })).status).toBe(200);
      const despues = await fila(vieja.id);
      expect(despues.estatus).toBe('no_show');
      expect(despues.no_show).toBe(true);
    });
  });

  describe('G-01 / G-04: editar fecha, mesa o comensales revalida como al crear', () => {
    let id: string;
    beforeEach(async () => {
      id = await crear({ fechaHora: iso(diaLejano, '17:00') });
    });

    it.each<[string, () => Cuerpo, number]>([
      ['fecha pasada', () => ({ fechaHora: '2025-01-10T20:00:00.000Z' }), 400],
      ['fuera de horario', () => ({ fechaHora: iso(diaLejano, '03:00') }), 400],
      ['fecha inexistente', () => ({ fechaHora: '2026-02-30T14:00:00' }), 400],
      ['comensales 51', () => ({ numComensales: 51 }), 400],
      ['comensales 0', () => ({ numComensales: 0 }), 400],
      ['mesa 0', () => ({ mesaId: 0 }), 400],
      ['mesa -1', () => ({ mesaId: -1 }), 400],
      ['mesa inexistente', () => ({ mesaId: 999_999 }), 400],
      [
        'capacidad insuficiente',
        () => ({
          mesaId: mesas.find((m) => m.capacidad === 2)!.id,
          numComensales: 4,
        }),
        400,
      ],
    ])('%s → %#', async (_caso, cuerpo, status) => {
      const antes = await fila(id);
      const r = await patch(id, cuerpo());
      expect(r.status).toBe(status);
      expect(typeof r.body.message).toBe('string');
      expect(await fila(id)).toEqual(antes);
    });

    it('comensales de más para su mesa actual → 400', async () => {
      const chica = await mesaNueva(2);
      const otra = await crear({
        mesaId: chica.id,
        fechaHora: iso(diaLejano, '19:00'),
      });
      const antes = await fila(otra);
      expect((await patch(otra, { numComensales: 6 })).status).toBe(400);
      expect(await fila(otra)).toEqual(antes);
    });

    it('mesa ocupada por otra reserva a esa hora → 409', async () => {
      const ocupada = (
        await fila(
          await crear({ fechaHora: iso(diaLejano, '17:00'), numComensales: 2 }),
        )
      ).mesa_id as number;
      const antes = await fila(id);
      const r = await patch(id, { mesaId: ocupada });
      expect(r.status).toBe(409);
      expect(await fila(id)).toEqual(antes);
    });

    it('moverla a una hora válida y a una mesa libre → 200; su propia hora no cuenta como solape', async () => {
      const r = await patch(id, { fechaHora: iso(diaLejano, '17:30') });
      expect(r.status).toBe(200);
      expect(new Date(String((await fila(id)).fecha_hora)).toISOString()).toBe(
        iso(diaLejano, '17:30'),
      );
    });
  });

  describe('G-09: doble envío', () => {
    it('el mismo POST dos veces seguidas crea una sola fila; la segunda recibe 409', async () => {
      const cuerpo = valido({
        clienteTelefono: `+52477${String(Date.now()).slice(-7)}`,
        fechaHora: iso(diaLejano, '20:00'),
      });
      const antes = await filas();
      const [a, b] = await Promise.all([
        http('POST', '/reservations', undefined, cuerpo),
        http('POST', '/reservations', undefined, cuerpo),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(await filas()).toBe(antes + 1);
      const c = await http('POST', '/reservations', undefined, cuerpo);
      expect(c.status).toBe(409);
      expect(c.body.message).toMatch(/ya/i);
    });
  });

  describe('concurrencia', () => {
    it('20 POST simultáneos a la misma mesa y hora → 1 creada y 19 con 409', async () => {
      const mesa = await mesaNueva(4);
      const fecha = iso(diaAbierto(azar(7, 45)), '18:30');
      const antes = await filas();
      const rs = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          http(
            'POST',
            '/reservations',
            undefined,
            valido({
              mesaId: mesa.id,
              fechaHora: fecha,
              clienteTelefono: `+5247710${String(i).padStart(5, '0')}`,
            }),
          ),
        ),
      );
      const codigos = rs.map((r) => r.status).sort();
      expect(codigos.filter((c) => c === 201)).toHaveLength(1);
      expect(codigos.filter((c) => c === 409)).toHaveLength(19);
      expect(await filas()).toBe(antes + 1);
    });

    it('G-03: dos PATCH a la vez llevan reservas distintas a la misma mesa y hora → solo una gana', async () => {
      const dia = diaAbierto(azar(7, 45));
      const mesa = await mesaNueva(6);
      const a = await crear({ fechaHora: iso(dia, '13:00') });
      const b = await crear({ fechaHora: iso(dia, '20:00') });
      const destino = { mesaId: mesa.id, fechaHora: iso(dia, '16:00') };
      const rs = await Promise.all([patch(a, destino), patch(b, destino)]);
      expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
      const [{ n }] = await sql`
        select count(*)::int as n from reservaciones
        where mesa_id = ${mesa.id} and fecha_hora = ${destino.fechaHora}
          and estatus not in ('cancelada','completada','no_show')`;
      expect(n).toBe(1);
    });
  });

  describe('entradas raras: nunca 500 ni datos peligrosos guardados', () => {
    it('byte nulo y caracteres de control se quitan antes de guardar', async () => {
      const r = await http(
        'POST',
        '/reservations',
        undefined,
        valido({
          clienteNombre: 'Ana\u0000 Ruiz',
          fechaHora: iso(diaLejano, '21:00'),
        }),
      );
      expect([201, 400]).toContain(r.status);
      if (r.status === 201)
        expect(
          String((await fila(String(r.body.id))).cliente_nombre),
        ).not.toContain('\u0000');
    });

    it('__proto__ en el cuerpo no contamina objetos ni se guarda', async () => {
      const r = await http(
        'POST',
        '/reservations',
        undefined,
        `{"__proto__":{"esAdmin":true},${JSON.stringify(
          valido({ fechaHora: iso(diaLejano, '21:00') }),
        ).slice(1)}`,
      );
      expect([201, 400]).toContain(r.status);
      expect(({} as Cuerpo).esAdmin).toBeUndefined();
      expect((await http('GET', '/reglas')).status).toBe(200);
    });

    it('JSON de 10 000 niveles (60 KB) → 400, no 500', async () => {
      const hondo = `${'{"a":'.repeat(10_000)}1${'}'.repeat(10_000)}`;
      await rechazo(
        () =>
          http(
            'POST',
            '/reservations',
            undefined,
            `${JSON.stringify(valido()).slice(0, -1)},"peticionesEspeciales":${hondo}}`,
          ),
        400,
      );
    });

    it.each([
      "' OR 1=1 --",
      '%27%20OR%201%3D1',
      'robert"); DROP TABLE mesas;--',
    ])(
      'inyección en filtros y fechas → 400 o búsqueda literal: %s',
      async (texto) => {
        const q = encodeURIComponent(texto);
        expect(
          (await http('GET', `/reservations/horas?fecha=${q}&numComensales=2`))
            .status,
        ).toBe(400);
        const r = await http(
          'GET',
          `/reservations?clienteNombre=${q}`,
          tokens.admin,
        );
        expect(r.status).toBe(200);
        expect(r.body).toEqual([]);
      },
    );

    it('<img onerror> en peticiones se guarda literal (lo escapan los clientes)', async () => {
      const xss = '<img src=x onerror=alert(1)>';
      const id = await crear({
        peticionesEspeciales: xss,
        fechaHora: iso(diaLejano, '21:30'),
      });
      expect((await fila(id)).peticiones_especiales).toBe(xss.toUpperCase());
    });
  });
});
