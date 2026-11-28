-- Reversa de 2026-11-28-montos-no-negativos.sql (solo quita las restricciones; no toca datos).
begin;
alter table public.ordenes drop constraint if exists ordenes_montos_no_negativos;
alter table public.orden_items drop constraint if exists orden_items_montos_no_negativos;
alter table public.pagos drop constraint if exists pagos_montos_no_negativos;
commit;
