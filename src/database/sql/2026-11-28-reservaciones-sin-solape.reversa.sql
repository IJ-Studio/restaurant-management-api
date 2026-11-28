-- Reversa de 2026-11-28-reservaciones-sin-solape.sql (no toca datos; deja btree_gist instalado).
begin;
alter table public.reservaciones drop constraint if exists reservaciones_sin_solape;
drop function if exists public.reserva_rango(timestamptz, integer);
commit;
