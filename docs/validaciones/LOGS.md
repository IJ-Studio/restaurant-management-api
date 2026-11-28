# Registros (logs) · qué cambió en el API

Regla: el log de producción (Render) lleva **requestId, método, ruta sin query, estatus y nombre/código del error**. Nunca el cuerpo, la query, tokens, contraseñas, correos, teléfonos ni el mensaje de un error de Drizzle (trae la consulta y sus parámetros).

| Dónde | Antes | Ahora | Commit |
|---|---|---|---|
| `AllExceptionsFilter` (5xx) | `[id] MÉTODO /ruta?query` + pila completa con su mensaje | `[id] MÉTODO /ruta 500 Nombre código=XXXX` + solo las líneas `at …` | `8d1c5ea`, `2e4f546` |
| `menu.service.ts:165` (G-08) | `console.log` del tipo de pedido y el folio | `Logger.log` (mismo texto, sin datos personales) | `a0ff92e` |
| `menu`, `mesas`, `orders`, `dashboard`, `pagos` (13 lugares) | `console.error('…', error)` con el objeto completo | `logger.error('…: ' + resumenError(error))` | `a0ff92e` |
| `metrics.controller.ts` (8) | `logger.error('…', err)` | `resumenError(err)` | `a0ff92e` |
| `ZenGuard` | `console.error(error.message)` | `logger.warn` con el nombre del error | `a0ff92e` |
| `resumenError` | — | `src/common/database/pg-errors.ts`: nombre + `código=` (Postgres, Stripe, Facturapi) | `d00314e` |

Guarda automática: `src/common/registros.spec.ts` falla si aparece un `console.*` en código de producción, un `logger.*` que interpola `password`, `token`, `authorization`, `email`, `telefono`, `body` o `dto`, o un logger que recibe el error entero.
