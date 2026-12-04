import { CacheService } from './cache.service';

/** BD simulada: cada `select` devuelve la siguiente fila de la cola; registra lo escrito y lo borrado. */
function bd(selects: unknown[][] = []) {
  const escrito: unknown[] = [];
  let consultas = 0;
  let borrados = 0;
  type Cadena = Promise<unknown> & {
    from: () => Cadena;
    where: () => Cadena;
    onConflictDoUpdate: () => Cadena;
    values: (v: unknown) => Cadena;
  };
  const cadena = (r: unknown): Cadena =>
    Object.assign(Promise.resolve(r), {
      from: () => cadena(r),
      where: () => cadena(r),
      onConflictDoUpdate: () => cadena(r),
      values: (v: unknown) => (escrito.push(v), cadena(r)),
    });
  const db = {
    select: () => (consultas++, cadena(selects.shift() ?? [])),
    insert: () => cadena(undefined),
    delete: () => (borrados++, cadena(undefined)),
  };
  return {
    db: db as never,
    escrito,
    consultas: () => consultas,
    borrados: () => borrados,
  };
}

describe('CacheService (sesiones en la BD)', () => {
  it('guarda la sesión en la BD con su caducidad', async () => {
    const f = bd();
    await new CacheService(f.db).set('session-a', '5', 60);
    expect(f.escrito).toEqual([
      {
        clave: 'session-a',
        valor: '"5"',
        expiraEn: expect.any(String) as unknown,
      },
    ]);
  });

  it('tras un reinicio (instancia nueva) la sesión sigue: se lee de la BD una sola vez', async () => {
    const futuro = new Date(Date.now() + 60_000).toISOString();
    const f = bd([[{ clave: 'session-a', valor: '"5"', expiraEn: futuro }]]);
    const cache = new CacheService(f.db);
    expect(await cache.get('session-a')).toBe('5');
    expect(await cache.get('session-a')).toBe('5');
    expect(f.consultas()).toBe(1);
  });

  it('lo que no está se recuerda como ausente y no consulta la BD en cada petición', async () => {
    const f = bd([[], [{ clave: 'revoked-1', valor: '1', expiraEn: null }]]);
    const cache = new CacheService(f.db);
    expect(await cache.get('revoked-1')).toBeNull();
    expect(await cache.get('revoked-1')).toBeNull();
    expect(f.consultas()).toBe(1);
  });

  it('lo que escribe esta instancia se ve al momento, aunque antes estuviera ausente', async () => {
    const f = bd([[]]);
    const cache = new CacheService(f.db);
    expect(await cache.get('revoked-1')).toBeNull();
    await cache.set('revoked-1', 123, 60);
    expect(await cache.get('revoked-1')).toBe(123);
  });

  it('cerrar sesión la borra de la memoria y de la BD', async () => {
    const f = bd([[]]);
    const cache = new CacheService(f.db);
    await cache.set('session-a', '5', 60);
    await cache.delete('session-a');
    expect(await cache.get('session-a')).toBeNull();
    expect(f.borrados()).toBe(2); // limpieza de caducadas al guardar + el cierre
  });

  it('sin BD funciona solo en memoria', async () => {
    const cache = new CacheService();
    await cache.set('session-a', '5', 60);
    expect(await cache.get('session-a')).toBe('5');
  });
});
