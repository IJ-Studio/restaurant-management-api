-- Categoría de la carta en la que se agrupa cada promoción (nula = «Sin categoría»).
-- Aditiva y compatible con el API desplegado: se aplica ANTES de desplegar el API que la usa.
-- La aplica una persona; el API nunca ejecuta migraciones. Reversa: 2026-12-05-promociones-categoria.reversa.sql
alter table public.promociones
  add column if not exists categoria_id integer references public.categorias_menu (id) on delete set null;

-- Cubre la clave foránea.
create index if not exists idx_promociones_categoria_id
  on public.promociones (categoria_id);
