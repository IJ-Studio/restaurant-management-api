import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Regla de registros: el código del API no usa `console.*` (va al log de Render sin control) y
 * ningún `logger.*` interpola datos sensibles. Los mensajes de error de Drizzle traen la consulta con
 * sus parámetros: se registra `resumenError(error)`, nunca el objeto entero.
 */
const RAIZ = join(__dirname, '..');
const archivos = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) return archivos(ruta);
    return /\.ts$/.test(e.name) && !/\.(spec|int-spec)\.ts$/.test(e.name)
      ? [ruta]
      : [];
  });
const codigo = archivos(RAIZ).map((ruta) => ({
  ruta: relative(RAIZ, ruta),
  lineas: readFileSync(ruta, 'utf8').split('\n'),
}));
const donde = (patron: RegExp) =>
  codigo.flatMap(({ ruta, lineas }) =>
    lineas
      .map((l, i) => (patron.test(l) ? `${ruta}:${i + 1}` : null))
      .filter((x): x is string => x !== null),
  );

describe('registros del API', () => {
  it('sin console.* en el código', () => {
    expect(donde(/\bconsole\.(log|error|warn|info|debug)\(/)).toEqual([]);
  });

  it('ningún logger interpola contraseñas, tokens, correos, teléfonos ni cuerpos', () => {
    const sensible =
      /logger\.(log|error|warn|debug|verbose)\(.*\$\{[^}]*(password|contrasena|authorization|token|email|correo|telefono|phone|body|dto)\b/i;
    expect(donde(sensible)).toEqual([]);
  });

  it('ningún logger recibe el objeto de error entero', () => {
    expect(
      donde(/logger\.(log|error|warn)\([^)]*,\s*(error|err|e)\s*\)/),
    ).toEqual([]);
  });
});
