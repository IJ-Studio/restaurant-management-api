-- Configuración global de la nómina en `restaurante`: cada cuánto se paga (semanal, quincenal o
-- mensual) y el % de propina que retiene el restaurante (único para todo el personal con propina).
-- Aditiva y compatible con el API desplegado: se aplica ANTES de desplegar el API que la usa.
-- La aplica una persona; el API nunca ejecuta migraciones. Reversa: 2026-12-05-nomina-config.reversa.sql
alter table public.restaurante
  add column if not exists frecuencia_pago varchar(10) not null default 'quincenal',
  add column if not exists propina_retenida_pct numeric(5, 2) not null default 0;

alter table public.restaurante drop constraint if exists ck_restaurante_frecuencia_pago;
alter table public.restaurante
  add constraint ck_restaurante_frecuencia_pago
  check (frecuencia_pago in ('semanal', 'quincenal', 'mensual'));

alter table public.restaurante drop constraint if exists ck_restaurante_propina_retenida_pct;
alter table public.restaurante
  add constraint ck_restaurante_propina_retenida_pct
  check (propina_retenida_pct >= 0 and propina_retenida_pct <= 100);
