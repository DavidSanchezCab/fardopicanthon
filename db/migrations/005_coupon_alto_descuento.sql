-- 005: un cupon de mas del 50% (incluido el 100% para ocasiones especiales) solo puede existir
-- acotado: con vencimiento y con tope de usos (<= 100). Ya incluido en schema.sql; esto es para la base existente.
-- Limita el dano si alguien con rol admin crea un cupon de 100% (CWE-840 / abuso de logica de negocio).
begin;
alter table catalog.coupons drop constraint if exists coupons_alto_descuento_acotado;
alter table catalog.coupons add constraint coupons_alto_descuento_acotado
  check (percent <= 50 or (expires_at is not null and max_uses is not null and max_uses <= 100));
commit;
