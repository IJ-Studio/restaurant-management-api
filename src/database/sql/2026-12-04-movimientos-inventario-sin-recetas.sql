-- Inventario: historial de movimientos y fuera recetas/ingredientes (2026-12-04).
-- 1) inventario_movimientos: cada entrada por orden de compra recibida, merma, ajuste, venta
--    (cajitas) y devolución, con el cambio con signo y las existencias que quedaron.
-- 2) Se borran recetas, recetas_ingredientes, ingredientes, proveedores_ingredientes,
--    categorias_ingrediente, unidades_medida y las vistas v_stock_ingredientes y
--    staging.ingredientes (revisión de datos): ningún código las usa
--    (decisión del dueño: no habrá recetas). Los insumos viven en inventario_productos.
-- Reversa: 2026-12-04-movimientos-inventario-sin-recetas.reversa.sql (restaura estructura y datos).
begin;

create table if not exists public.inventario_movimientos (
  id serial primary key,
  producto_id integer not null references public.inventario_productos(id) on delete cascade,
  tipo varchar(20) not null
    constraint inventario_movimientos_tipo_check
    check (tipo in ('entrada', 'merma', 'ajuste', 'venta', 'devolucion')),
  cantidad numeric(10,3) not null,
  existencias numeric(10,3) not null,
  referencia varchar(60),
  motivo text,
  usuario_id integer references public.users(id) on delete set null,
  creado_en timestamp not null default now()
);
create index if not exists idx_inventario_movimientos_producto
  on public.inventario_movimientos (producto_id, creado_en desc);
create index if not exists idx_inventario_movimientos_usuario_id
  on public.inventario_movimientos (usuario_id);
alter table public.inventario_movimientos enable row level security;
-- Misma política que el resto de las tablas del API (solo los roles que existan en esta base).
do $$
declare roles text;
begin
  select string_agg(quote_ident(rolname), ', ') into roles from pg_roles
  where rolname in ('admin_role', 'operator_role', 'readonly_role', 'sgr_backend', 'sgr_cocina',
                    'sgr_migraciones', 'sgr_punto_venta', 'sgr_solo_lectura');
  if roles is not null and not exists (select 1 from pg_policies
      where tablename = 'inventario_movimientos' and policyname = 'acceso_roles_backend') then
    execute format('create policy acceso_roles_backend on public.inventario_movimientos for all to %s using (true) with check (true)', roles);
  end if;
end $$;
-- Permisos explícitos, los mismos que dan en producción los privilegios por defecto (así no depende
-- de ellos: en una base sin esos privilegios el API no podría escribir el historial).
do $$
declare r record;
begin
  for r in select * from (values
      ('sgr_backend', 'select, insert, update, delete', 'usage, select'),
      ('operator_role', 'select, insert, update, delete', 'usage'),
      ('admin_role', 'all', 'all'),
      ('sgr_migraciones', 'all', 'all'),
      ('readonly_role', 'select', null)) as v(rol, tabla, secuencia)
  loop
    if exists (select 1 from pg_roles where rolname = r.rol) then
      execute format('grant %s on public.inventario_movimientos to %I', r.tabla, r.rol);
      if r.secuencia is not null then
        execute format('grant %s on sequence public.inventario_movimientos_id_seq to %I', r.secuencia, r.rol);
      end if;
    end if;
  end loop;
end $$;

drop view if exists public.v_stock_ingredientes;
drop view if exists staging.ingredientes;
drop table if exists public.recetas_ingredientes;
drop table if exists public.proveedores_ingredientes;
drop table if exists public.recetas;
drop table if exists public.ingredientes;
drop table if exists public.categorias_ingrediente;
drop table if exists public.unidades_medida;

commit;
