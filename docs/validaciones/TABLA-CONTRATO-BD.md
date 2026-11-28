# Tabla-contrato de la base (28-nov-2026)

Fuente: base local de pruebas construida con el esquema de Drizzle + los SQL de `src/database/sql/` + los 13 CHECK que la auditoría del 21-nov vio en producción (`_entrada/reportes/auditoria-esquema-20261121`). **No se leyó producción** (no hay credencial `sgr_solo_lectura` en el entorno).

Lectura: *BD* es lo que la base rechaza sola; *DTO* es lo que el API rechaza antes con 400; *hueco* es lo que solo uno de los dos cubre. «Propuesta» = archivo `2026-11-28-*.sql`, **sin aplicar en producción**.

| Tabla | Columna | BD hoy | DTO que lo cubre | Hueco / propuesta |
|---|---|---|---|---|
| reservaciones | cliente_nombre | NOT NULL, varchar(150) | `CreateReservationDto`: `NombrePersona` 2–120, normalizado | — |
| reservaciones | cliente_telefono | varchar(20), nulo | `TelefonoValido` E.164 (MX empieza 2–9) | — |
| reservaciones | cliente_email | varchar(150), nulo | `CorreoValido` ≤254 | DTO admite hasta 254 y la columna 150: >150 daría 400 genérico (22001) — ver HALLAZGOS H-12 |
| reservaciones | fecha_hora | NOT NULL timestamptz | `IsDateString strict` + reglas de horario (crear y editar) | — |
| reservaciones | num_comensales | NOT NULL smallint | 1–50 en crear y editar | **Propuesta** CHECK 1–50 (`reservaciones-checks`) |
| reservaciones | estatus | varchar(30) default `confirmada` | `IsIn` 5 valores + transiciones en el servicio | **Propuesta** CHECK de la lista |
| reservaciones | mesa_id + rango | FK mesas (no action) | capacidad y solape con `pg_advisory_xact_lock` | **Propuesta** EXCLUDE gist sin solape entre activas (`reservaciones-sin-solape`) |
| reservaciones | canal | varchar(30) | `IsIn` 6 canales | sin CHECK (bajo riesgo) |
| reservaciones | peticiones_especiales | text | ≤500 | — |
| ordenes | subtotal, impuestos, propina, descuentos, total | numeric nulos | los calcula el servidor | **Propuesta** CHECK ≥ 0 (`montos-no-negativos`) |
| ordenes | folio | UNIQUE | — | — |
| orden_items | cantidad | NOT NULL smallint | 1–99 | **Propuesta** CHECK ≥ 1 |
| orden_items | precio_unitario | NOT NULL numeric | lo pone el servidor (precio del cliente → 400) | **Propuesta** CHECK ≥ 0 |
| orden_items | orden_id | FK ON DELETE CASCADE | — | coherente: las partidas se van con el pedido |
| pagos | monto, propina, cambio | monto NOT NULL | `ChargeOrderDto`: monto ≥ 0.01, propina 0–100 000 | **Propuesta** CHECK ≥ 0 |
| pagos | orden_id | FK no action | — | coherente: un pedido con pagos no se borra (23503, probado) |
| stripe_events | event_id | PRIMARY KEY | dedupe del webhook | ya es único: no hace falta propuesta |
| nomina_movimientos | monto, periodo, justificación, tipo, concepto | 5 CHECK (como producción) | `MovimientoNominaDto` (monto ≥ 0.01, periodo, justificación ≥ 5) | — el API responde 400 antes de la BD |
| reportes_problemas | descripción, ruta, tipo | 3 CHECK | DTO 10–1000, ruta `/…` | — |
| consentimientos | tipo, origen | 2 CHECK | `CONSENT_TYPES`, `CONSENT_ORIGINS` | — |
| solicitudes_factura | orden_id, estatus | UNIQUE(orden_id), CHECK estatus | duplicado → 409 | — |
| perfiles_facturacion | rfc, codigo_postal | sin CHECK | `pagos.dto.ts`: RFC y CP de 5 dígitos | hueco solo en BD (bajo riesgo: solo escribe el API) |
| users | email | UNIQUE + índice único en `lower(email)` | `Correo` en minúsculas | — |
| platillos | precio | numeric | `IsNumber` 2 decimales, 0–100 000 | precio 0 permitido a propósito (regla de negocio, no se cambió) |
| inventario_productos | stock, min/max | sin CHECK | `@Min(0)` en DTO | hueco solo en BD |
| mesas | numero | UNIQUE | — | — |

## Restricciones por tabla (todas, base local con propuestas aplicadas)

Generado con `pg_constraint`; columnas NOT NULL contadas sin las del sistema.

| Tabla | NOT NULL | FK | CHECK / UNIQUE / EXCLUDE |
|---|---|---|---|
| alergenos | 2 | 0 | UNIQUE (nombre) |
| areas_salon | 2 | 0 | UNIQUE (nombre) |
| backups | 7 | 0 | — |
| categorias_estacion | 2 | 2 | — |
| categorias_gasto | 2 | 0 | UNIQUE (nombre) |
| categorias_ingrediente | 2 | 0 | UNIQUE (nombre) |
| categorias_menu | 2 | 0 | CHECK tipo ∈ {comida, bebida}; UNIQUE (nombre) |
| cierres_caja | 2 | 1 | — |
| clientes | 1 | 1 | UNIQUE (user_id) |
| codigos_verificacion | 7 | 1 | CHECK (((intentos >= 0) AND (intentos <= 5))) |
| combos | 3 | 0 | — |
| consentimientos | 6 | 1 | CHECK origen ∈ {movil, web}; CHECK tipo ∈ {aviso_privacidad, notificaciones_push, reportes_errores} |
| cupones | 4 | 0 | UNIQUE (codigo) |
| departamentos | 2 | 0 | UNIQUE (nombre) |
| device_tokens | 6 | 1 | CHECK platform ∈ {android, ios}; UNIQUE (token) |
| direcciones_cliente | 3 | 1 | — |
| empleados | 1 | 2 | UNIQUE (rfc_empleado); UNIQUE (user_id); UNIQUE (numero_empleado); UNIQUE (curp); UNIQUE (nss) |
| estaciones_cocina | 2 | 0 | UNIQUE (nombre) |
| estatus_mesa | 2 | 2 | UNIQUE (mesa_id) |
| facturas | 4 | 2 | UNIQUE (folio_fiscal) |
| grupos_modificadores | 2 | 0 | — |
| horarios | 2 | 0 | CHECK (((dia_semana >= 0) AND (dia_semana <= 6))); UNIQUE (dia_semana) |
| horarios_especiales | 2 | 0 | UNIQUE (fecha) |
| ingredientes | 4 | 4 | — |
| inventario_mermas | 8 | 2 | — |
| inventario_ordenes | 6 | 1 | — |
| inventario_productos | 11 | 0 | — |
| inventario_proveedor_producto | 3 | 2 | UNIQUE (proveedor_id, producto_id) |
| inventario_proveedores | 7 | 0 | — |
| logs_auditoria | 2 | 1 | — |
| menus_del_dia | 4 | 0 | — |
| menus_del_dia_items | 3 | 2 | — |
| mesas | 3 | 1 | UNIQUE (numero) |
| metodos_pago | 2 | 0 | UNIQUE (nombre) |
| metodos_pago_guardados | 5 | 1 | — |
| modificadores | 3 | 1 | — |
| nomina | 5 | 1 | — |
| nomina_movimientos | 11 | 3 | CHECK ((char_length(btrim(justificacion)) >= 5)); CHECK ((periodo_fin >= periodo_inicio)); CHECK ((monto > (0))); CHECK concepto ∈ {bono, horas_extra, propina, reembolso, objeto_roto, danio, reparacion, consumo, anticipo, faltante_caja, otro, correccion}; CHECK tipo ∈ {suma, resta}; UNIQUE (corrige_id) |
| orden_items | 5 | 5 | CHECK (((cantidad >= 1) AND (precio_unitario >= (0)) AND (COALESCE(descuento, (0)) >= (0)) AND (COALESCE(subtotal, (0)) >= (0)))) |
| ordenes | 2 | 6 | CHECK (((COALESCE(subtotal, (0)) >= (0)) AND (COALESCE(descuentos, (0)) >= (0)) AND (COALESCE(impuestos, (0)) >= (0)) AND (COALESCE(propina, (0)) >= (0)) AND (COALESCE(total, (0)) >= (0)))); UNIQUE (folio) |
| pagos | 4 | 3 | CHECK (((monto >= (0)) AND (COALESCE(propina, (0)) >= (0)) AND (COALESCE(cambio, (0)) >= (0)))) |
| perfiles_facturacion | 7 | 1 | — |
| platillos | 4 | 2 | CHECK (((nivel_picante >= 0) AND (nivel_picante <= 5))); UNIQUE (codigo) |
| platillos_alergenos | 2 | 2 | — |
| platillos_modificadores | 2 | 2 | — |
| promociones | 4 | 0 | — |
| proveedores | 2 | 0 | CHECK (((calificacion >= (0)) AND (calificacion <= (5)))) |
| proveedores_ingredientes | 4 | 3 | — |
| puestos | 3 | 1 | — |
| recetas | 2 | 2 | — |
| recetas_ingredientes | 5 | 3 | UNIQUE (receta_id, ingrediente_id) |
| reembolsos | 3 | 2 | — |
| refresh_tokens | 5 | 1 | UNIQUE (token_hash) |
| registros_eliminados | 5 | 2 | — |
| reportes_problemas | 5 | 0 | CHECK (((ruta) ~~ '/%')); CHECK (((char_length(descripcion) >= 10) AND (char_length(descripcion) <= 1000))); CHECK tipo ∈ {no-funciona, dato-incorrecto, accesibilidad, otro} |
| reservaciones | 4 | 3 | CHECK (((num_comensales >= 1) AND (num_comensales <= 50))); CHECK estatus ∈ {pendiente, confirmada, cancelada, completada, no_show}; EXCLUDE (solape) |
| restaurante | 3 | 0 | — |
| roles | 4 | 0 | UNIQUE (name) |
| solicitudes_factura | 6 | 4 | CHECK estatus ∈ {pendiente, emitida, rechazada}; UNIQUE (orden_id) |
| stripe_events | 2 | 0 | — |
| subcategorias_menu | 3 | 1 | — |
| system_settings | 3 | 0 | UNIQUE (key) |
| unidades_medida | 3 | 0 | UNIQUE (abreviatura); UNIQUE (nombre) |
| users | 14 | 0 | UNIQUE (email) |
| variantes_platillo | 3 | 1 | — |
| ventas | 6 | 1 | — |
