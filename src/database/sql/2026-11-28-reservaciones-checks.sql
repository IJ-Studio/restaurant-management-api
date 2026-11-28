-- PROPUESTA SIN APLICAR (28-nov). Segunda red en la base para lo que ya valida el API en
-- reservaciones: comensales de 1 a 50 (DTO de creación y edición) y estatus de la lista cerrada
-- (UpdateReservationDto). Hoy una escritura directa o un servicio nuevo podría guardar 0, 999 o
-- 'borrada' y el plano, la disponibilidad y el modelo de ausencias darían resultados raros.
-- fecha_hora ya es NOT NULL desde el esquema base: no hace falta tocarla.
--
-- Riesgo: si ya hay filas que violan la regla, VALIDATE falla y la transacción se deshace (no se
-- aplica nada). ADD ... NOT VALID solo bloquea un instante; VALIDATE revisa la tabla sin bloquear
-- escrituras. Contar antes, en solo lectura (con el rol sgr_solo_lectura):
--   begin read only;
--   select count(*) filter (where num_comensales not between 1 and 50) as comensales_fuera,
--          count(*) filter (where estatus is not null and estatus not in
--            ('pendiente','confirmada','cancelada','completada','no_show')) as estatus_raros
--   from public.reservaciones;
--   rollback;
-- Ambos deben ser 0. Reversa: 2026-11-28-reservaciones-checks.reversa.sql
begin;
alter table public.reservaciones
  add constraint reservaciones_num_comensales_rango
    check (num_comensales between 1 and 50) not valid,
  add constraint reservaciones_estatus_valido
    check (estatus in ('pendiente','confirmada','cancelada','completada','no_show')) not valid;
alter table public.reservaciones validate constraint reservaciones_num_comensales_rango;
alter table public.reservaciones validate constraint reservaciones_estatus_valido;
commit;
