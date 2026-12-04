-- Reversa de 2026-12-04-movimientos-inventario-sin-recetas.sql: vuelve a crear las tablas de
-- recetas e ingredientes con los datos que tenían en producción el 2026-12-04 (recetas,
-- recetas_ingredientes y proveedores_ingredientes estaban vacías) y quita el historial.
begin;

create table public.unidades_medida (
  id serial primary key,
  nombre varchar(50) not null unique,
  abreviatura varchar(10) not null unique,
  tipo varchar(20)
);
create table public.categorias_ingrediente (
  id serial primary key,
  nombre varchar(100) not null unique,
  icono varchar(50)
);
create table public.ingredientes (
  id serial primary key,
  categoria_id integer references public.categorias_ingrediente(id),
  nombre varchar(150) not null,
  descripcion text,
  unidad_compra_id integer not null references public.unidades_medida(id),
  unidad_uso_id integer not null references public.unidades_medida(id),
  factor_conversion numeric(10,4) default 1,
  precio_unitario numeric(10,4),
  stock_minimo numeric(10,3) default 0,
  stock_maximo numeric(10,3),
  stock_actual numeric(10,3) default 0,
  punto_reorden numeric(10,3),
  es_alergeno boolean default false,
  alergeno_id integer references public.alergenos(id),
  perecedero boolean default false,
  dias_caducidad integer,
  codigo_barras varchar(50),
  activo boolean default true,
  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);
create table public.recetas (
  id serial primary key,
  platillo_id integer not null references public.platillos(id) on delete cascade,
  variante_id integer references public.variantes_platillo(id),
  version smallint default 1,
  activa boolean default true,
  costo_calculado numeric(10,4),
  margen_pct numeric(5,2),
  procedimiento text,
  foto_emplatado text,
  tiempo_prep_min integer,
  porcion_gramos numeric(7,2),
  creado_en timestamptz default now(),
  actualizado_en timestamptz default now()
);
create table public.recetas_ingredientes (
  id serial primary key,
  receta_id integer not null references public.recetas(id) on delete cascade,
  ingrediente_id integer not null references public.ingredientes(id),
  cantidad numeric(10,4) not null,
  unidad_id integer not null references public.unidades_medida(id),
  es_opcional boolean default false,
  notas varchar(255),
  unique (receta_id, ingrediente_id)
);
create table public.proveedores_ingredientes (
  proveedor_id integer not null references public.proveedores(id),
  ingrediente_id integer not null references public.ingredientes(id),
  precio numeric(10,4) not null,
  unidad_id integer not null references public.unidades_medida(id),
  tiempo_entrega integer,
  es_principal boolean default false,
  codigo_proveedor varchar(50),
  primary key (proveedor_id, ingrediente_id)
);
create index idx_ingredientes_alergeno_id on public.ingredientes (alergeno_id);
create index idx_ingredientes_categoria_id on public.ingredientes (categoria_id);
create index idx_ingredientes_unidad_compra_id on public.ingredientes (unidad_compra_id);
create index idx_ingredientes_unidad_uso_id on public.ingredientes (unidad_uso_id);
create index idx_proveedores_ingredientes_ingrediente_id on public.proveedores_ingredientes (ingrediente_id);
create index idx_proveedores_ingredientes_unidad_id on public.proveedores_ingredientes (unidad_id);
create index idx_recetas_platillo_id on public.recetas (platillo_id);
create index idx_recetas_variante_id on public.recetas (variante_id);
create index idx_recetas_ingredientes_unidad_id on public.recetas_ingredientes (unidad_id);
create index idx_recetas_ingredientes_ingrediente_id on public.recetas_ingredientes (ingrediente_id);
create trigger trg_upd_ingredientes before update on public.ingredientes
  for each row execute function fn_actualizar_timestamp();
create trigger trg_upd_recetas before update on public.recetas
  for each row execute function fn_actualizar_timestamp();

insert into public.unidades_medida (id, nombre, abreviatura, tipo) values
  (1, 'Kilogramo', 'kg', 'peso'),
  (2, 'Gramo', 'g', 'peso'),
  (3, 'Libra', 'lb', 'peso'),
  (4, 'Litro', 'l', 'volumen'),
  (5, 'Mililitro', 'ml', 'volumen'),
  (6, 'Cucharada', 'cda', 'volumen'),
  (7, 'Cucharadita', 'cdita', 'volumen'),
  (8, 'Taza', 'taza', 'volumen'),
  (9, 'Pieza', 'pza', 'cantidad'),
  (10, 'Porción', 'prc', 'cantidad'),
  (11, 'Paquete', 'paq', 'cantidad');
insert into public.categorias_ingrediente (id, nombre, icono) values
  (14, 'Carnes y Proteínas', '🥩'),
  (15, 'Verduras y Frutas', '🥦'),
  (16, 'Frutas de Barra', '🍓'),
  (17, 'Lácteos', '🥛'),
  (18, 'Abarrotes', '🛒'),
  (19, 'Bebidas e Insumos', '🍹');
-- Todos en kg (compra y uso), perecederos, sin existencias, creados el 2026-04-14.
insert into public.ingredientes
  (id, nombre, categoria_id, dias_caducidad, precio_unitario, unidad_compra_id, unidad_uso_id, perecedero, creado_en, actualizado_en)
select v.id, v.nombre, v.categoria_id, v.dias_caducidad, v.precio_unitario, 1, 1, true,
  '2026-04-14 08:34:17.795079+00', '2026-04-14 08:34:17.795079+00'
from (values
  (31, 'Carne Molida', 14, 5, 250),
  (32, 'Cecina', 14, 5, 250),
  (33, 'Arrachera', 14, 7, 270),
  (34, 'Pollo', 14, 5, 110),
  (35, 'Chuleta', 14, 7, 150),
  (36, 'Chorizo Huasteco', 14, 7, 200),
  (37, 'Chorizo Argentino', 14, 7, 110),
  (38, 'Chistorra', 14, 7, 110),
  (39, 'Lomo', 14, 7, 130),
  (40, 'Rib Eye', 14, 7, 700),
  (41, 'New York', 14, 7, 700),
  (42, 'Camarón', 14, 3, 265),
  (43, 'Camarón Coctelero', 14, 3, 230),
  (44, 'Chicharrón', 14, 30, 150),
  (45, 'Filete', 14, 7, 230),
  (46, 'Salmón', 14, 5, 150),
  (47, 'Atún', 14, 90, 25),
  (48, 'Alitas', 14, 5, 100),
  (49, 'Tocino', 14, 14, 200),
  (50, 'Salchichas', 14, 14, 35),
  (51, 'Jitomate', 15, 7, 40),
  (52, 'Jalapeño', 15, 7, 35),
  (53, 'Cebolla', 15, 14, 50),
  (54, 'Zanahoria', 15, 14, 25),
  (55, 'Pimientos', 15, 7, 130),
  (56, 'Calabaza', 15, 7, 30),
  (57, 'Pepino', 15, 7, 35),
  (58, 'Cebolla Morada', 15, 14, 30),
  (59, 'Pera', 15, 7, 75),
  (60, 'Aguacate', 15, 5, 120),
  (61, 'Manzana', 15, 14, 85),
  (62, 'Plátano Macho', 15, 7, 60),
  (63, 'Uva', 15, 7, 200),
  (64, 'Nuez', 15, 90, 900),
  (65, 'Guayaba', 15, 5, 40),
  (66, 'Melón', 16, 7, 35),
  (67, 'Piña', 16, 7, 50),
  (68, 'Sandía', 16, 7, 150),
  (69, 'Canela', 16, 180, 25),
  (70, 'Limón', 16, 7, 70),
  (71, 'Kiwi', 16, 7, 110),
  (72, 'Mango', 16, 5, 80),
  (73, 'Manzana Barra', 16, 14, 65),
  (74, 'Fresa', 16, 5, 50),
  (75, 'Zarzamora', 16, 5, 50)
) as v(id, nombre, categoria_id, dias_caducidad, precio_unitario);
select setval('unidades_medida_id_seq', (select max(id) from public.unidades_medida));
select setval('categorias_ingrediente_id_seq', (select max(id) from public.categorias_ingrediente));
select setval('ingredientes_id_seq', (select max(id) from public.ingredientes));

create view public.v_stock_ingredientes as
  select i.id, i.nombre, i.stock_actual, i.stock_minimo, um.abreviatura as unidad,
    case when i.stock_actual <= 0 then 'agotado'
         when i.stock_actual <= i.stock_minimo then 'bajo'
         else 'ok' end as alerta
  from public.ingredientes i join public.unidades_medida um on um.id = i.unidad_uso_id
  where i.activo = true;

-- Vista de revisión de datos del esquema staging (solo si ese esquema existe en esta base).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'staging') then
    execute $v$
      create view staging.ingredientes as
        select i.id, i.nombre, ci.nombre as categoria, i.stock_actual, i.stock_minimo,
          um_uso.abreviatura as unidad_uso, um_compra.abreviatura as unidad_compra,
          i.precio_unitario, i.activo,
          case when i.stock_actual = 0 then 'sin_stock'
               when i.stock_actual < i.stock_minimo then 'bajo_minimo'
               when i.precio_unitario is null then 'sin_precio'
               else 'ok' end as estado_datos
        from public.ingredientes i
          left join public.categorias_ingrediente ci on ci.id = i.categoria_id
          left join public.unidades_medida um_uso on um_uso.id = i.unidad_uso_id
          left join public.unidades_medida um_compra on um_compra.id = i.unidad_compra_id
    $v$;
    grant select, insert, update, delete on staging.ingredientes to operator_role;
    grant all on staging.ingredientes to admin_role;
    grant select on staging.ingredientes to readonly_role;
  end if;
end $$;

drop table if exists public.inventario_movimientos;

commit;
