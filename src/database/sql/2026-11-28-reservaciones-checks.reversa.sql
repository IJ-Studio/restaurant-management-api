-- Reversa de 2026-11-28-reservaciones-checks.sql (solo quita las restricciones; no toca datos).
begin;
alter table public.reservaciones
  drop constraint if exists reservaciones_num_comensales_rango,
  drop constraint if exists reservaciones_estatus_valido;
commit;
