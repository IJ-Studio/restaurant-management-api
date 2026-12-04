-- Pedidos de mesa confirmados por el mesero y por el cliente, y existencias de las cajitas.
-- Solo añade columnas nulas o con valor por defecto: no cambia filas ni bloquea escrituras más
-- que un instante. Reversa: 2026-12-04-confirmaciones-y-existencias.reversa.sql
--
-- - ordenes.confirmado_mesero_en/por: el mesero confirma el pedido en la mesa; hasta entonces el
--   pedido del cliente queda en 'por_confirmar' y cocina no lo ve.
-- - ordenes.confirmado_cliente_en: el cliente confirma que el mesero se lo confirmó.
-- - ordenes.inventario_descontado: ya se restó del inventario (se devuelve al cancelar).
-- - platillos.inventario_producto_id: producto de inventario que descuenta cada venta (cajitas).
begin;
alter table public.ordenes
  add column if not exists confirmado_mesero_en timestamptz,
  add column if not exists confirmado_mesero_por integer references public.users(id) on delete set null,
  add column if not exists confirmado_cliente_en timestamptz,
  add column if not exists inventario_descontado boolean not null default false;
alter table public.platillos
  add column if not exists inventario_producto_id integer references public.inventario_productos(id) on delete set null;
create index if not exists idx_ordenes_confirmado_mesero_por on public.ordenes (confirmado_mesero_por);
create index if not exists idx_platillos_inventario_producto_id on public.platillos (inventario_producto_id);
commit;
