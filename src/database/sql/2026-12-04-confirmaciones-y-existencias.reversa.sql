-- Reversa de 2026-12-04-confirmaciones-y-existencias.sql. Antes, devolver a 'abierta' los pedidos
-- que sigan en 'por_confirmar' para que cocina los vea:
--   update public.ordenes set estatus = 'abierta' where estatus = 'por_confirmar';
begin;
drop index if exists public.idx_platillos_inventario_producto_id;
drop index if exists public.idx_ordenes_confirmado_mesero_por;
alter table public.platillos drop column if exists inventario_producto_id;
alter table public.ordenes
  drop column if exists inventario_descontado,
  drop column if exists confirmado_cliente_en,
  drop column if exists confirmado_mesero_por,
  drop column if exists confirmado_mesero_en;
commit;
