-- Apartados fijados en la barra lateral, por usuario (se comparten con la app móvil).
-- Aditiva y compatible con el API desplegado: se aplica ANTES de desplegar el API que la usa.
-- La aplica una persona; el API nunca ejecuta migraciones. Reversa: 2026-12-05-apartados-fijados.reversa.sql
create table if not exists public.apartados_fijados (
  user_id integer not null references public.users (id) on delete cascade,
  clave text not null check (clave ~ '^[a-z0-9_-]{1,40}$'),
  orden smallint not null,
  creado_en timestamptz not null default now(),
  primary key (user_id, clave)
);

create index if not exists idx_apartados_fijados_user_orden
  on public.apartados_fijados (user_id, orden);

alter table public.apartados_fijados enable row level security;
drop policy if exists acceso_roles_backend on public.apartados_fijados;
create policy acceso_roles_backend on public.apartados_fijados for all
  to sgr_backend, sgr_migraciones, sgr_solo_lectura, sgr_cocina, sgr_punto_venta, admin_role, operator_role, readonly_role
  using (true) with check (true);
