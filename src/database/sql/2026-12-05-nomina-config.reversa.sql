-- Reversa de 2026-12-05-nomina-config.sql. Pierde la frecuencia de pago y el % de propina retenido.
alter table public.restaurante drop constraint if exists ck_restaurante_propina_retenida_pct;
alter table public.restaurante drop constraint if exists ck_restaurante_frecuencia_pago;
alter table public.restaurante
  drop column if exists propina_retenida_pct,
  drop column if exists frecuencia_pago;
