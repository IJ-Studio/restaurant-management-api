/**
 * La base se defiende sola, sin el API: inserciones directas inválidas en la base local de pruebas.
 * Cada caso corre en una transacción que se deshace; la carrera de 20 conexiones borra lo que crea.
 * Los casos de las propuestas del 28-nov (src/database/sql/2026-11-28-*.sql) corren solo con
 * PROPUESTAS_28NOV=1, tras aplicarlas en esa base local. Se niega a correr si DATABASE_URL no es local.
 *
 *   DATABASE_URL=postgresql://…@127.0.0.1:54339/quijote_validaciones [PROPUESTAS_28NOV=1] \
 *   pnpm test:integracion -- bd-restricciones
 */
import postgres from 'postgres';

const BD = process.env.DATABASE_URL ?? '';
const esLocal = /^[a-z]+:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)(:\d+)?\//.test(
  BD,
);
if (BD && !esLocal) {
  throw new Error('DATABASE_URL no es local: la prueba se aborta.');
}
const describeLocal = BD ? describe : describe.skip;

const Deshacer = new Error('deshacer');

describeLocal('restricciones de la base (sin API)', () => {
  const sql = postgres(BD, { max: 25, onnotice: () => undefined });
  let mesa: number;
  let aplicadas: Set<string>;

  /** Código de Postgres con el que falla `consulta` (o null si pasa), siempre sin dejar rastro. */
  const codigo = async (
    consulta: (tx: postgres.TransactionSql) => Promise<unknown>,
  ): Promise<string | null> => {
    let resultado: string | null = null;
    try {
      await sql.begin(async (tx) => {
        try {
          await consulta(tx);
        } catch (e) {
          resultado = (e as { code?: string }).code ?? 'sin-codigo';
        }
        throw Deshacer;
      });
    } catch (e) {
      if (e !== Deshacer) throw e;
    }
    return resultado;
  };
  const reserva = (
    tx: postgres.TransactionSql,
    extra: Record<string, unknown>,
  ) =>
    tx`insert into reservaciones ${tx({
      cliente_nombre: 'PRUEBA BD',
      fecha_hora: '2030-01-15T20:00:00Z',
      num_comensales: 2,
      estatus: 'confirmada',
      ...extra,
    })}`;
  const conPropuestas = process.env.PROPUESTAS_28NOV === '1';
  /** Caso de una propuesta: con PROPUESTAS_28NOV=1 corre y exige que la restricción exista. */
  const casoPropuesta = conPropuestas ? it : it.skip;
  const exigir = (nombre: string) => expect(aplicadas.has(nombre)).toBe(true);

  beforeAll(async () => {
    [{ id: mesa }] = await sql<{ id: number }[]>`
      insert into mesas (area_id, numero, nombre, capacidad)
      values (1, ${`BD${Date.now() % 1_000_000}`}, 'Mesa de prueba BD', 4) returning id`;
    aplicadas = new Set(
      (
        await sql<{ conname: string }[]>`select conname from pg_constraint
          where connamespace = 'public'::regnamespace`
      ).map((c) => c.conname),
    );
  });

  afterAll(async () => {
    await sql`delete from reservaciones where mesa_id = ${mesa}`;
    await sql`delete from mesas where id = ${mesa}`;
    await sql.end();
  });

  describe('existentes', () => {
    it.each<[string, Record<string, unknown>, string]>([
      ['nombre nulo', { cliente_nombre: null }, '23502'],
      ['fecha nula', { fecha_hora: null }, '23502'],
      ['comensales nulo', { num_comensales: null }, '23502'],
      ['mesa inexistente', { mesa_id: 2_000_000_000 }, '23503'],
      [
        'nombre de 151 (varchar 150)',
        { cliente_nombre: 'A'.repeat(151) },
        '22001',
      ],
      ['byte nulo en texto', { peticiones_especiales: 'a\u0000b' }, '22021'],
      ['comensales fuera de smallint', { num_comensales: 40_000 }, '22003'],
    ])('reservación con %s → %s', async (_caso, extra, esperado) => {
      expect(await codigo((tx) => reserva(tx, extra))).toBe(esperado);
    });

    it('nómina: monto 0, periodo invertido y justificación corta → 23514', async () => {
      const mov =
        (extra: Record<string, unknown>) => (tx: postgres.TransactionSql) =>
          tx`insert into nomina_movimientos ${tx({
            empleado_id: '00000000-0000-0000-0000-000000000000',
            tipo: 'suma',
            concepto: 'bono',
            monto: 100,
            periodo_inicio: '2026-11-01',
            periodo_fin: '2026-11-15',
            justificacion: 'Bono por evento',
            autor_id: 1,
            ...extra,
          })}`;
      expect(await codigo(mov({ monto: 0 }))).toBe('23514');
      expect(await codigo(mov({ periodo_fin: '2026-10-01' }))).toBe('23514');
      expect(await codigo(mov({ justificacion: '  ab  ' }))).toBe('23514');
    });

    it('reporte de problema con ruta que no empieza con «/» → 23514', async () => {
      expect(
        await codigo(
          (tx) => tx`insert into reportes_problemas (tipo, descripcion, ruta)
            values ('otro', 'Descripción suficiente', 'menu')`,
        ),
      ).toBe('23514');
    });

    it('UTF-8 raro, 1 MB de texto y fechas a ±100 años se guardan tal cual (el API pone los límites)', async () => {
      const raro = 'Zoë 👩🏽‍🍳 مرحبا é ﷽';
      let leido: Record<string, unknown> | undefined;
      expect(
        await codigo(async (tx) => {
          [leido] = await tx`${reserva(tx, {
            cliente_nombre: raro,
            peticiones_especiales: 'x'.repeat(1024 * 1024),
            fecha_hora: '2126-11-28T20:00:00Z',
          })} returning cliente_nombre, length(peticiones_especiales) as largo`;
          await reserva(tx, { fecha_hora: '1926-11-28T20:00:00Z' });
        }),
      ).toBeNull();
      expect(leido).toEqual({ cliente_nombre: raro, largo: 1024 * 1024 });
    });

    it('borrar una mesa con reservas → 23503 (no se pierden reservas)', async () => {
      expect(
        await codigo(async (tx) => {
          await reserva(tx, { mesa_id: mesa });
          await tx`delete from mesas where id = ${mesa}`;
        }),
      ).toBe('23503');
    });

    it('borrar un pedido con pagos → 23503; sus partidas se van en cascada', async () => {
      expect(
        await codigo(async (tx) => {
          const [o] = await tx<
            { id: string }[]
          >`insert into ordenes (tipo, estatus, total)
            values ('mesa', 'pagada', 100) returning id`;
          await tx`insert into orden_items (orden_id, platillo_id, cantidad, precio_unitario)
            values (${o.id}, (select min(id) from platillos), 1, 100)`;
          await tx`insert into pagos (orden_id, metodo_pago_id, monto)
            values (${o.id}, 1, 100)`;
          await tx`delete from ordenes where id = ${o.id}`;
        }),
      ).toBe('23503');
    });
  });

  describe('propuestas del 28-nov (si están aplicadas)', () => {
    casoPropuesta('comensales 0 y 51, estatus inventado → 23514', async () => {
      exigir('reservaciones_num_comensales_rango');
      expect(await codigo((tx) => reserva(tx, { num_comensales: 0 }))).toBe(
        '23514',
      );
      expect(await codigo((tx) => reserva(tx, { num_comensales: 51 }))).toBe(
        '23514',
      );
      expect(await codigo((tx) => reserva(tx, { estatus: 'borrada' }))).toBe(
        '23514',
      );
    });

    casoPropuesta(
      'dos activas encimadas en la misma mesa → 23P01; una cancelada no estorba',
      async () => {
        exigir('reservaciones_sin_solape');
        expect(
          await codigo(async (tx) => {
            await reserva(tx, { mesa_id: mesa });
            await reserva(tx, {
              mesa_id: mesa,
              fecha_hora: '2030-01-15T21:00:00Z',
            });
          }),
        ).toBe('23P01');
        expect(
          await codigo(async (tx) => {
            await reserva(tx, { mesa_id: mesa, estatus: 'cancelada' });
            await reserva(tx, { mesa_id: mesa });
            // Justo al terminar la anterior (90 min) ya no se cruzan.
            await reserva(tx, {
              mesa_id: mesa,
              fecha_hora: '2030-01-15T21:30:00Z',
            });
          }),
        ).toBeNull();
      },
    );

    casoPropuesta(
      '20 conexiones insertan a la vez la misma mesa y hora sin el bloqueo del API → solo 1',
      async () => {
        exigir('reservaciones_sin_solape');
        const rs = await Promise.allSettled(
          Array.from(
            { length: 20 },
            () =>
              sql`insert into reservaciones (cliente_nombre, fecha_hora, num_comensales, estatus, mesa_id)
              values ('PRUEBA CARRERA', '2031-03-10T20:00:00Z', 2, 'confirmada', ${mesa})`,
          ),
        );
        const fallos = rs
          .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
          .map((r) => (r.reason as { code?: string }).code);
        expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(fallos).toEqual(Array(19).fill('23P01'));
      },
    );

    casoPropuesta('total, cantidad o pago negativos → 23514', async () => {
      exigir('pagos_montos_no_negativos');
      expect(
        await codigo(
          (tx) =>
            tx`insert into ordenes (tipo, estatus, total) values ('mesa', 'abierta', -1)`,
        ),
      ).toBe('23514');
      expect(
        await codigo(async (tx) => {
          const [o] = await tx<
            { id: string }[]
          >`insert into ordenes (tipo, estatus, total)
              values ('mesa', 'abierta', 10) returning id`;
          await tx`insert into orden_items (orden_id, platillo_id, cantidad, precio_unitario)
              values (${o.id}, (select min(id) from platillos), 0, 10)`;
        }),
      ).toBe('23514');
      expect(
        await codigo(async (tx) => {
          const [o] = await tx<
            { id: string }[]
          >`insert into ordenes (tipo, estatus, total)
              values ('mesa', 'abierta', 10) returning id`;
          await tx`insert into pagos (orden_id, metodo_pago_id, monto, propina)
              values (${o.id}, 1, 10, -5)`;
        }),
      ).toBe('23514');
    });
  });
});
