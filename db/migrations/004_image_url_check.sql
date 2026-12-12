-- 004: restringe products.image_url (CWE-79 / CWE-434). Ya incluido en schema.sql; esto es para la base existente
-- sin recrearla. Solo acepta fotos propias (/images/<nombre>.<ext>) o el bucket products con nombre uuid,
-- y solo jpg/jpeg/png/webp: nada de SVG, javascript:, data: ni otros hosts.
begin;
alter table catalog.products drop constraint if exists products_image_url_check;
alter table catalog.products add constraint products_image_url_check check (length(image_url) <= 300 and (
  image_url ~ '^/images/[a-z0-9][a-z0-9-]*\.(jpg|jpeg|png|webp)$' or
  image_url ~ '^https://qxyyamjqnemcegbstbui\.supabase\.co/storage/v1/object/public/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$'));
-- el bucket ya estaba asi; se reafirma por si alguien lo cambio desde el panel
update storage.buckets set public = true, file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'] where id = 'products';
commit;
