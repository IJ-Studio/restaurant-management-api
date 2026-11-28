# Matriz de casos · reservaciones y entradas raras (28-nov-2026)

Corrida contra el API local (`:10100`) y la base de pruebas. Suite: `src/integracion/reservaciones.int-spec.ts` (115 casos) y `src/integracion/bd-restricciones.int-spec.ts` (16). Cada rechazo comprueba que **la base no cambió** (conteo de filas o la fila completa antes y después).

**Antes** = API de `origin/develop` (`1967025`). **Después** = rama `fix/validaciones-reservaciones`.

```bash
_entrada/validaciones/api-local.sh api            # API :10100 contra 127.0.0.1:54339
API_URL=http://localhost:10100 DATABASE_URL=postgresql://postgres@127.0.0.1:54339/quijote_validaciones \
  pnpm test:integracion -- reservaciones bd-restricciones
```

## Público: `POST /reservations`

| Caso | Esperado | Antes | Después |
|---|---|---|---|
| Nombre vacío, 1 letra, 121, solo espacios, con números, `<script>`, `'; DROP TABLE x;--`, emoji | 400 con mensaje, sin fila | 400 | 400 |
| O'Brien, Zoë, María-José, Ñandú | 201 | 201 | 201 |
| Espacios extremos y `Zoe` + diéresis combinada | se recorta y se guarda en NFC | sí | sí |
| Teléfono vacío, con letras, 9 y 11 dígitos | 400 | 400 | 400 |
| Teléfono `0000000000` | 400 | **201** | 400 |
| `477-123 45 67`, `+1 415 555 0100` | 201 en E.164 | sí | sí |
| Correo sin @, sin dominio, 255+, doble @, `a@b` | 400 | 400 | 400 |
| Correo con espacios y mayúsculas | se recorta y se guarda en minúsculas | sí | sí |
| Correo de 151 a 254 | 400 del campo | 400 genérico de la base | 400 del campo |
| Fecha pasada, 2026-02-30, 99:99, año 9999, texto | 400 | 400 | 400 |
| Fuera de horario, más de 60 días, menos de 1 h | 400 con el motivo | 400 | 400 |
| Fecha sin zona (`2026-12-20T11:00:00`) | hora del restaurante | **400 (la tomaba en UTC)** | 201 a las 11:00 locales |
| Comensales 0, -1, 1.5, "abc", vacío, 51 | 400 | 400 | 400 |
| 50 comensales (sin mesa tan grande) | 409 con mensaje, no 400 | 409 | 409 |
| Más que la mesa elegida | 400 «Esa mesa es para N…» | 400 | 400 |
| Más que la mesa más grande (sin mesa) | 409 | 409 | 409 |
| Mesa 0 | 400 | **201 (asignaba otra)** | 400 |
| Mesa negativa, inexistente, decimal, deshabilitada | 400 | 400 | 400 |
| Peticiones de 501, ocasión de 61 | 400 | 400 | 400 |
| `canal: admin` | 400 | **201** | 400 |
| Campo de más (`estatus`, `id`, `canceladoPor`), `{"$ne":1}` | 400 | 400 | 400 |
| `__proto__` en el cuerpo | se ignora, sin contaminar objetos | sí | sí |
| JSON roto | 400 en español | 400 «Unexpected end of JSON input» | 400 «La información enviada no tiene un formato válido.» |
| `Content-Type: text/plain` | 400 sin fila | 400 | 400 |
| Cuerpo de 5 MB | 413 | **500** | 413 |
| JSON de 10 000 niveles (60 KB) | 400 | **500** | 400 |
| Byte nulo en el nombre | nunca 500 ni guardado | se quita | se quita |
| `<img onerror>` en peticiones | se guarda literal | sí | sí (web y app lo muestran escapado: no hay `dangerouslySetInnerHTML` ni WebView) |
| Doble envío (mismo cuerpo, a la vez) | 1 fila; la otra 409 | **2 filas** | 1 fila + 409 |
| 20 POST a la vez, misma mesa y hora | 1 × 201 y 19 × 409 | sí | sí |

## Disponibilidad

| Caso | Esperado | Antes | Después |
|---|---|---|---|
| `horas`: fecha 2026-13-01, «mañana», comensales 0 y 51 | 400 | 400 | 400 |
| `availability`: hora 24:00, comensales 0, duración 14 y 241, fecha basura | 400 | 400 | 400 |
| `map`: 2026-02-30, 99:99, basura, 51 comensales | 400 | 400 | 400 |
| Inyección en `fecha` (`' OR 1=1 --`, `%27…`) | 400 | 400 | 400 |

## Personal

| Caso | Esperado | Antes | Después |
|---|---|---|---|
| PATCH sin token / mesero; GET cocina o cliente | 401 / 403 | sí | sí |
| GET mesero | 200 | sí | sí |
| Id `abc`, `123`, 5 000 caracteres, uuid inexistente | 400/404 | 400/404 | 400/404 (sin llegar a la base) |
| Listado: `fechaDesde=ayer`, `fechaHasta=2026-02-30`, `estatus=borrada`, `page=-1`, `limit=100000`, `orden=…`, nombre de 200 | 400 | **200 con todo** | 400 |
| Filtros reales de web y app | 200 | 200 | 200 |
| Inyección en `clienteNombre` | búsqueda literal | sí | sí |
| Listado trae `mesaNumero` | sí | **no** | sí |
| Cancelar sin motivo / solo espacios | 400 | 400 | 400 |
| Motivo de 2 y de 301 | 400 | **200** | 400 |
| pendiente → confirmada → completada | 200 | 200 | 200 |
| completada → cualquier estado, notas en completada | 409 | **200** | 409 |
| pendiente → completada | 409 | **200** | 409 |
| Cancelar una cancelada | 409 sin reescribir motivo/autor/fecha | **200 y reescribía** | 409 |
| no_show antes de la hora | 400 | **200** | 400 |
| no_show después de la hora | 200 y marca `no_show` | 200 sin marcar | 200 y marca |
| Editar: fecha pasada, fuera de horario, inexistente, 51, 0, mesa 0/-1/inexistente, capacidad insuficiente | 400 y sin cambio | **200 en 10 de 11** | 400 |
| Editar: más comensales que su mesa | 400 | **200** | 400 |
| Editar: mesa ocupada a esa hora | 409 | **200 (encimadas)** | 409 |
| Editar a hora válida (no choca consigo misma) | 200 | 200 | 200 |
| Dos PATCH a la vez a la misma mesa y hora | 1 × 200 y 1 × 409 | **2 × 200** | 200 + 409 |

## Base sin API (`bd-restricciones.int-spec.ts`)

| Caso | Esperado | Resultado |
|---|---|---|
| Nombre, fecha o comensales nulos | 23502 | sí |
| Mesa inexistente | 23503 | sí |
| Nombre de 151, byte nulo, comensales 40 000 | 22001 / 22021 / 22003 | sí |
| Nómina: monto 0, periodo invertido, justificación «  ab  » | 23514 | sí |
| Reporte con ruta sin «/» | 23514 | sí |
| UTF-8 raro, 1 MB, fechas 1926 y 2126 | se guardan tal cual (el API pone los límites) | sí |
| Borrar mesa con reservas / pedido con pagos | 23503 | sí |
| **Propuestas (`PROPUESTAS_28NOV=1`)**: comensales 0 y 51, estatus inventado | 23514 | sí |
| Dos activas encimadas; cancelada no estorba; justo al terminar sí cabe | 23P01 / sin error | sí |
| 20 conexiones sin el bloqueo del API | 1 entra, 19 × 23P01 | sí |
| Total, cantidad o propina negativos | 23514 | sí |

## Otros dominios (sección 5): lo que se revisó

- **Auth**: mismo mensaje y hash ficticio para correo inexistente o contraseña mala; bloqueo por intentos; refresh de un solo uso; contraseña 8–128 en el acceso. Cubierto por `auth-lockout.spec.ts`, `auth.service.spec.ts` y X-07. Pendiente P-07.
- **Pedidos**: cantidad 1–99 entera, precio del cliente rechazado, transiciones por rol, cancelar pagado: cubierto por `entre-cuentas` (19/19) y `entradas` (5/5). Nuevo: el error interno ya no llega al cliente (H-19).
- **Cobro/Stripe (Sandbox)**: monto, propina 0–100 000, método inválido, doble cobro 409, webhook sin firma: `caja-pagos-facturas` 18/21 (3 de Facturapi, P-04).
- **Menú, promociones, inventario, nómina**: precio 0–100 000 con 2 decimales (0 permitido a propósito), fechas invertidas de promoción → 400, stock ≥ 0, nómina valida antes de la base (400, no 422; revisado en el código y en los DTO). Sin cambios.
- **Usuarios**: `PATCH /users/:id` con `roleId`, `isActive` o `password` → 400 (pipe estricto).
