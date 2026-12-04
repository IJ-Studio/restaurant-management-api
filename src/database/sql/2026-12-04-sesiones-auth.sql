-- Sesiones del API en la BD: antes vivían en la memoria del proceso y cada reinicio o despliegue
-- (Render gratuito duerme tras 15 min sin uso) cerraba la sesión de todos.
-- Aditiva: se aplica ANTES de desplegar el API que la usa. Reversa: 2026-12-04-sesiones-auth.reversa.sql
begin;

create table if not exists public.sesiones_auth (
  clave varchar(100) primary key,
  valor text not null,
  expira_en timestamptz
);
create index if not exists idx_sesiones_auth_expira on public.sesiones_auth (expira_en);

alter table public.sesiones_auth enable row level security;
do $$
declare roles text;
begin
  select string_agg(quote_ident(rolname), ', ') into roles from pg_roles
  where rolname in ('admin_role', 'operator_role', 'readonly_role', 'sgr_backend', 'sgr_cocina',
                    'sgr_migraciones', 'sgr_punto_venta', 'sgr_solo_lectura');
  if roles is not null and not exists (select 1 from pg_policies
      where tablename = 'sesiones_auth' and policyname = 'acceso_roles_backend') then
    execute format('create policy acceso_roles_backend on public.sesiones_auth for all to %s using (true) with check (true)', roles);
  end if;
end $$;

-- Permisos explícitos (una base sin los privilegios por defecto de producción también funciona).
do $$
declare r record;
begin
  for r in select * from (values
      ('sgr_backend', 'select, insert, update, delete'),
      ('operator_role', 'select, insert, update, delete'),
      ('admin_role', 'all'),
      ('sgr_migraciones', 'all')) as v(rol, tabla)
  loop
    if exists (select 1 from pg_roles where rolname = r.rol) then
      execute format('grant %s on public.sesiones_auth to %I', r.tabla, r.rol);
    end if;
  end loop;
  -- Ni lectura ni API de datos de Supabase: guarda identificadores de sesión.
  for r in select rolname from pg_roles where rolname in ('readonly_role', 'anon', 'authenticated') loop
    execute format('revoke all on public.sesiones_auth from %I', r.rolname);
  end loop;
end $$;

commit;
