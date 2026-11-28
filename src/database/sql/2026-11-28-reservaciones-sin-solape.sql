-- PROPUESTA SIN APLICAR (28-nov). Segunda red contra reservas que se cruzan en la misma mesa: el API
-- ya lo impide con pg_advisory_xact_lock('reservaciones') al crear y al editar (G-03), pero un
-- proceso que escriba sin ese bloqueo (script, consola de Supabase, servicio nuevo) podría encimar
-- dos reservas activas. La restricción de exclusión lo rechaza en la base con 23P01.
--
-- Rango de cada reserva: [fecha_hora, fecha_hora + duracion_min) con 90 min si falta, igual que
-- ReservationsService.estadoMesas. Solo las activas (pendiente o confirmada) y con mesa.
-- timestamptz + interval es STABLE (por los días y meses); con minutos no depende de la zona, por
-- eso la función se declara IMMUTABLE, que es lo que exige un índice.
--
-- Riesgo: si hoy hay dos reservas activas encimadas en una mesa, el ALTER falla y no se aplica
-- nada. AllExceptionsFilter ya traduce 23P01 a 409 con mensaje (mismo PR). Necesita btree_gist (en
-- Supabase está en el esquema extensions). Contar antes, en solo lectura:
--   begin read only;
--   select count(*) from public.reservaciones a join public.reservaciones b
--     on a.mesa_id = b.mesa_id and a.id < b.id
--    and a.estatus in ('pendiente','confirmada') and b.estatus in ('pendiente','confirmada')
--    and a.fecha_hora < b.fecha_hora + make_interval(mins => coalesce(b.duracion_min, 90))
--    and b.fecha_hora < a.fecha_hora + make_interval(mins => coalesce(a.duracion_min, 90));
--   rollback;
-- Debe ser 0. Reversa: 2026-11-28-reservaciones-sin-solape.reversa.sql
begin;
create extension if not exists btree_gist with schema extensions;
create or replace function public.reserva_rango(inicio timestamptz, minutos integer)
  returns tstzrange
  language sql immutable parallel safe
  set search_path = ''
  as $$ select pg_catalog.tstzrange(inicio, inicio + pg_catalog.make_interval(mins => coalesce(minutos, 90)), '[)') $$;
alter table public.reservaciones
  add constraint reservaciones_sin_solape
  exclude using gist (
    mesa_id with operator(pg_catalog.=),
    public.reserva_rango(fecha_hora, duracion_min) with operator(pg_catalog.&&)
  ) where (mesa_id is not null and estatus in ('pendiente','confirmada'));
commit;
