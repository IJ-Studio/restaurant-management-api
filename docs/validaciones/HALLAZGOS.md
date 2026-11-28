# Hallazgos · validaciones del 28-nov-2026

Método: prueba roja contra el API local y su base de pruebas → arreglo → la misma prueba en verde. Un hallazgo sin prueba roja no se tocó. Estados: **confirmado y arreglado**, **no se reproduce**, **pendiente** (con su riesgo y dónde está anotado).

Base de pruebas: clúster local `127.0.0.1:54339`, base `quijote_validaciones` (esquema de Drizzle + los SQL de `src/database/sql/` + los 13 CHECK de producción). No se leyó ni escribió producción.

## Reservaciones (G-01 … G-10)

| Id | Hallazgo | Estado | Prueba roja → verde | Commit |
|---|---|---|---|---|
| G-01 | `PATCH /reservations/:id` no revalidaba fecha (pasada, fuera de horario, inexistente), mesa (inexistente, capacidad, solape) ni comensales (51) | Confirmado y arreglado: misma `validarReserva`, `estadoMesas` y `mesaElegida` que la creación; la reserva no choca consigo misma | `reservaciones.int-spec` «G-01 / G-04» (12 casos rojos); `reservations.update.spec` | `87d239d`, `541ffe8` |
| G-02 | Transiciones sin validar: se podía reabrir una completada, saltar de pendiente a completada, marcar «no llegó» antes de la hora y cancelar dos veces reescribiendo motivo y autor | Confirmado y arreglado: mapa de transiciones; finales → 409 «Esa reserva ya no se puede modificar.»; `no_show` antes de la hora → 400; la actualización exige que siga activa (otra petición no la reabre) | «G-02» (4 casos rojos) | `87d239d` |
| G-03 | El PATCH no usaba transacción ni el bloqueo: dos ediciones a la vez podían dejar dos reservas en la misma mesa y hora | Confirmado y arreglado: transacción + `pg_advisory_xact_lock('reservaciones')` cuando cambia fecha, mesa o comensales | «G-03: dos PATCH a la vez» (rojo: los dos 200) | `87d239d` |
| G-04 | `mesaId` sin `@Min(1)` (0 se tomaba como «sin mesa» y asignaba otra) y comensales sin `@Max(50)` al editar | Confirmado y arreglado | «mesa 0» rojo (201) | `541ffe8` |
| G-05 | `GET/PATCH /reservations/:id` con id raro | **No se reproduce**: ya daba 400 (22P02 → 400) o 404. Se añadió `ParseUUIDPipe` con mensaje propio para no llegar a la base | «G-05» verde antes y después | `541ffe8` |
| G-06 | Motivo de cancelación: vacío y espacios ya daban 400; **2 caracteres y 301 pasaban** | Confirmado (parcial) y arreglado: 3–300 ya normalizado | «G-06» (2 casos rojos) | `541ffe8` |
| G-08 | `menu.service.ts:165` `console.log` (tipo de pedido y folio, sin datos personales) y **13 `console.error` en el API que imprimían el objeto de error completo** (en Drizzle trae la consulta con sus parámetros: nombres, teléfonos) | Confirmado y arreglado: `Logger` con `resumenError` (nombre y código) y prueba `src/common/registros.spec.ts` que falla si vuelve un `console.*` o un log con datos | `registros.spec.ts` | `a0ff92e`, `d00314e` |
| G-09 | Doble envío de `POST /reservations` (mismos datos, a la vez) creaba dos filas | Confirmado y arreglado: el mismo teléfono a la misma hora en 10 s → 409 con mensaje, dentro del bloqueo | «G-09» rojo (201 + 201) | `87d239d` |
| G-09 (pedido) | Doble envío de `POST /pedidos/mesa` suma la partida dos veces (el pedido es un carrito abierto) | **Pendiente** (P-03): web y móvil desactivan el botón mientras envían | — | — |
| G-09 (cobro) | Cobro doble | **No se reproduce**: el segundo cobro total da 409 (`FOR UPDATE` + lo restante); suite de caja 18/21 (los 3 restantes son de Facturapi, ver P-04) | `caja-pagos-facturas.int-spec` | — |
| G-10 | Al pasar a `no_show` nunca se marcaba la columna `no_show`, que es la que usa el modelo de ausencias para aprender (siempre 0) | Confirmado y arreglado | «no_show … marca no_show» | `87d239d` |

## Otros hallazgos del API

| Id | Hallazgo | Estado | Commit |
|---|---|---|---|
| H-11 | Teléfono `0000000000` aceptado (+520000000000) | Arreglado: MX empieza con 2–9 (`TELEFONO_E164`, publicado en `/reglas`) | `d21934d` |
| H-12 | Correo de reserva de 151–254: el DTO lo dejaba y la columna es de 150 → 400 genérico de la base | Arreglado: `MaxLength(150)` con el mensaje del campo | `fde96d6` |
| H-13 | JSON de 60 KB con 10 000 niveles (bajo el límite de 100 KB) → **500** (desborde en class-transformer) | Arreglado: más de 32 niveles → 400 | `5c29621` |
| H-14 | Cuerpo de 5 MB → **500** | Arreglado: 413 «La información enviada es demasiado grande.» | `8d1c5ea` |
| H-15 | JSON roto → 400 con «Unexpected end of JSON input» (inglés, técnico) | Arreglado: «La información enviada no tiene un formato válido.» | `8d1c5ea` |
| H-16 | `fechaHora` sin zona se tomaba en la hora del servidor (UTC en Render): 11:00 se guardaba como 05:00 locales y salía «fuera de horario» | Arreglado: sin zona = hora del restaurante, y debe existir | `87d239d` |
| H-17 | `GET /reservations?fechaDesde=ayer` devolvía **todas** las reservas; `page`, `limit`, `orden` se ignoraban en silencio | Arreglado: DTO de consulta estricto → 400 | `541ffe8` |
| H-18 | `canal` libre (cualquier texto de 20, p. ej. «admin») | Arreglado: lista cerrada de 6 canales | `541ffe8` |
| H-19 | Pedidos: un fallo de la base se devolvía como 400 con el mensaje interno (consulta SQL y parámetros) | Arreglado: los errores de Postgres con código los traduce el filtro; el resto, 500 genérico | `a0ff92e` |
| H-20 | `ZenGuard` lanzaba el bloqueo dentro del `try` y su `catch` se lo tragaba (no está activo en `main.ts`) | Arreglado y probado | `a0ff92e` |
| H-21 | El log de un 5xx llevaba la URL con query y el mensaje del error | Arreglado: ruta sin query, estatus, nombre y código | `8d1c5ea` |
| H-22 | `GET /reservations` no traía el número de la mesa: la web (admin y sala) decía «sin mesa» en todas y la móvil mostraba el id | Arreglado: `mesaNumero` (campo nuevo, aditivo) | `b41608b` |
| H-23 | Mensajes de comensales distintos («Debe haber al menos 1 comensal», «Máximo 50 comensales») a los de `/reglas`, web y app | Arreglado: «El número de personas debe ser de 1 a 50.» | `e03452b` |
| H-24 | Una restricción de exclusión (23P01) se traduciría a 500 | Preparado: 409 con alternativa (para la propuesta de solape) | `ee51bcc` |
| H-25 | En la base local, la corrida roja dejó **1 reserva con 51 comensales y 3 pares encimados** en la misma mesa: lo que el API sin arreglos permitía. Producción podría tener filas así de antes | Pendiente de revisar en producción (P-06) con las consultas de solo lectura de cada propuesta | — |

## Pendientes (con riesgo para el lunes)

| Id | Qué | Riesgo en la demo | Cómo evitarlo |
|---|---|---|---|
| P-01 | `GET /reservations` entrega teléfono y correo también a mesero y cajero (la web no los muestra; la app los usa para WhatsApp desde la ficha) | Ninguno visible | Recortar por rol requiere acordar el contrato con la app (no se cambió) |
| P-02 | `POST /reservations` es público: cualquiera puede mandar `canal: telefono` o `presencial` | Ninguno | Verificar la sesión del personal en esa ruta (sesión opcional en una ruta pública) |
| P-03 | Doble envío de un pedido suma la partida dos veces | Bajo: botones desactivados mientras envían | Llave de idempotencia por petición |
| P-04 | Facturapi Sandbox sin suscripción (DT-04 de la web): 3 pruebas de facturación fallan | No mostrar facturación timbrada en vivo | Renovar la cuenta de pruebas |
| P-06 | Propuestas SQL sin aplicar; no se contaron filas en producción (no hay rol `sgr_solo_lectura` en el entorno) | Ninguno: el API ya valida | Correr las consultas de solo lectura de cada archivo; si dan 0, aplicar con autorización |
| P-07 | Cuenta bloqueada responde 429 solo para correos registrados (deja saber que el correo existe) | Ninguno | Responder igual para correos inexistentes |
| P-08 | El listado de reservas no pagina (trae todo) | Ninguno con el volumen actual | Paginación acordada con web y app |
| P-11 | Dos admins editando a la vez: el bloqueo evita la corrupción, pero no hay 409 por `actualizadoEn` desfasado | Ninguno | Opcional: comparar `actualizadoEn` |
