-- PROPUESTA SIN APLICAR (28-nov). Montos que nunca deben ser negativos en pedidos, partidas y pagos.
-- El API los calcula del precio de la carta y valida propina y monto (ChargeOrderDto: propina >= 0,
-- monto >= 0.01), pero la base acepta cualquier número: un error de cálculo o una escritura directa
-- dejaría un total o un pago negativo y los cortes de caja saldrían mal sin avisar.
-- La cantidad de una partida va de 1 en adelante (CreateOrderMesaDto: 1 a 99).
--
-- Riesgo: si ya hay filas fuera de regla, VALIDATE falla y no se aplica nada. Revisar antes que no
-- haya descuentos guardados como negativos (el API los guarda positivos). Contar en solo lectura:
--   begin read only;
--   select
--     (select count(*) from public.ordenes where subtotal < 0 or descuentos < 0 or impuestos < 0
--        or propina < 0 or total < 0) as ordenes,
--     (select count(*) from public.orden_items where cantidad < 1 or precio_unitario < 0
--        or descuento < 0 or subtotal < 0) as partidas,
--     (select count(*) from public.pagos where monto < 0 or propina < 0 or cambio < 0) as pagos;
--   rollback;
-- Los tres deben ser 0. Reversa: 2026-11-28-montos-no-negativos.reversa.sql
-- stripe_events.event_id ya es PRIMARY KEY (2026-10-25-stripe-events.sql): no hace falta un UNIQUE.
begin;
alter table public.ordenes
  add constraint ordenes_montos_no_negativos check (
    coalesce(subtotal, 0) >= 0 and coalesce(descuentos, 0) >= 0 and coalesce(impuestos, 0) >= 0
    and coalesce(propina, 0) >= 0 and coalesce(total, 0) >= 0) not valid;
alter table public.orden_items
  add constraint orden_items_montos_no_negativos check (
    cantidad >= 1 and precio_unitario >= 0 and coalesce(descuento, 0) >= 0
    and coalesce(subtotal, 0) >= 0) not valid;
alter table public.pagos
  add constraint pagos_montos_no_negativos check (
    monto >= 0 and coalesce(propina, 0) >= 0 and coalesce(cambio, 0) >= 0) not valid;
alter table public.ordenes validate constraint ordenes_montos_no_negativos;
alter table public.orden_items validate constraint orden_items_montos_no_negativos;
alter table public.pagos validate constraint pagos_montos_no_negativos;
commit;
