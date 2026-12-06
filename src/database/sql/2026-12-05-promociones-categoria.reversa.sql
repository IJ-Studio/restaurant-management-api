-- Reversa de 2026-12-05-promociones-categoria.sql. Pierde la categoría asignada a cada promoción.
drop index if exists public.idx_promociones_categoria_id;
alter table public.promociones drop column if exists categoria_id;
