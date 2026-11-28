# Pruebas cruzadas web ↔ móvil ↔ API (lado API)

La suite cruzada vive en la web (`scripts/cruzadas/`, `tests/cruzadas/`) y en la móvil (`src/features/reservations/__tests__/cruzadas.integration.test.ts`); el resultado completo, con la tabla X-04, está en `docs/validaciones/CRUZADAS.md` de la web. Aquí, cómo levantar el lado del API y qué cubre del servidor.

## Entorno

1. Base local nueva (no `quijote_local`): `initdb` en otro puerto (`54339`), DDL generado con `drizzle-kit generate` **sin conexión** (config temporal sin credenciales), los SQL de `src/database/sql/` en orden y los 13 CHECK que la auditoría del 21-nov vio en producción. Semilla: `_entrada/semilla-local.sql` + una mesa de 10.
2. API: `_entrada/validaciones/api-local.sh api` → `:10100`. El lanzador aborta si `DATABASE_URL` no es local o si las llaves de Stripe/Facturapi no son `sk_test_`. `TZ=UTC` como Render.
3. Webhook de Stripe (Sandbox) solo para la suite de caja: `stripe listen --forward-to localhost:10100/pagos/webhook` con la llave de prueba.

## Qué comprobó el servidor

| Id | Resultado |
|---|---|
| X-01 | La reserva que manda la web pública (sin canal, peticiones vacías, acentos) se guarda con `canal = web` y la app la lee sin excepción |
| X-02 | Cambio desde la app → visible en el listado de la web; transición inválida → 409 «Esa reserva ya no se puede modificar.» en los dos |
| X-03 | Total del pedido = suma de sus partidas (precio de la carta); nadie recalcula IVA |
| X-04 | 19/19 entradas coherentes: mismo código y mismo mensaje por las dos rutas |
| X-05 | Ningún flujo real recibe 400 por campo de más; fecha con zona y sin zona aceptadas (sin zona = hora del restaurante, H-16) |
| X-06 | Misma mesa y hora desde web y app a la vez: una 201 y la otra 409 «Elige otra mesa u otra hora.» |
| X-07 | Cerrar sesión en un cliente no cierra el otro (sesión por dispositivo, DM-14) |
| X-08 | El listado trae todo lo que leen los dos clientes; faltaba `mesaNumero` (H-22, arreglado) |
