# Deuda de validaciones · API (28-nov-2026)

Equivalente a `docs/DEUDA-TECNICA.md` de la web para lo que quedó pendiente en esta revisión. Detalle y riesgo en `HALLAZGOS.md` (P-xx).

| Id | Descripción | Impacto | Razón para no hacerlo ahora | Prioridad |
|---|---|---|---|---|
| DV-P01 | Teléfono y correo de la reserva visibles para mesero y cajero en `GET /reservations` | Más datos personales de los necesarios en dos roles | La app los usa para WhatsApp y correo desde la ficha: recortar rompe a otro cliente | Media |
| DV-P02 | `canal` de personal (`telefono`, `presencial`) aceptado en la ruta pública | Etiqueta incorrecta en estadísticas y en el modelo de ausencias | Requiere sesión opcional en una ruta pública | Baja |
| DV-P03 | Doble envío de pedido suma la partida | Partida duplicada si el cliente no bloquea | Necesita llave de idempotencia acordada con web y app | Media |
| DV-P06 | Propuestas SQL `2026-11-28-*` sin aplicar en producción | Sin segunda red en la base | Escritura en producción: solo con autorización y tras contar en solo lectura | Media |
| DV-P07 | El 429 de cuenta bloqueada revela que el correo existe | Enumeración leve de cuentas | Cambia el flujo del login de web y app | Baja |
| DV-P08 | Listado de reservas sin paginación | Respuestas grandes con el tiempo | Contrato de web y app (esperan un arreglo) | Baja |
| DV-P11 | Sin 409 por `actualizadoEn` desfasado | El último que guarda gana (sin corrupción gracias al bloqueo) | Opcional en el encargo | Baja |
| DV-P12 | `tsc --noEmit` marca 2 errores previos en `src/auth/auth.service.spec.ts` (236 y 269) | Ninguno en ejecución (Jest los compila con `ts-jest` aislado) | Ajenos a esta revisión; mismos 2 en `origin/develop` | Baja |
