-- Reversa de 2026-12-04-sesiones-auth.sql. Antes, desplegar el API anterior (sesiones en memoria):
-- al borrar la tabla, las sesiones abiertas se pierden y hay que volver a iniciar sesión.
drop table if exists public.sesiones_auth;
