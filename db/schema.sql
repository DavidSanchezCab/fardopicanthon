-- E-commerce Picanthon - esquema v2 (schemas, BCNF). Re-ejecutable: recrea todo desde cero.
-- core: perfiles y roles | catalog: productos, cupones, reseñas | sales: carrito y pedidos
-- audit: bitacora admin | api: UNICO schema expuesto a PostgREST (vistas + rpc). Ver db/API.md
begin;

-- limpieza (v1 en public y corridas anteriores)
drop view if exists public.orders_with_total;
drop table if exists public.reviews, public.order_items, public.orders, public.cart_items,
  public.coupons, public.products, public.profiles cascade;
drop function if exists public.handle_new_user(), public.is_admin(), public.set_address(text),
  public.cart_set(uuid,int), public.cart_total(text), public.checkout(text),
  public.add_review(uuid,text), public.set_order_status(uuid,boolean) cascade;
drop policy if exists products_admin_write on storage.objects;
drop schema if exists api, audit, sales, catalog, core cascade;

create schema core;  create schema catalog;  create schema sales;
create schema audit; create schema api;

-- ============ core ============
create table core.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Cliente' check (length(display_name) between 1 and 40),
  address      text not null default '' check (length(address) <= 300)
);
create table core.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role    text not null default 'cliente' check (role in ('cliente','admin'))
);

create function core.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into core.profiles(id, display_name)
  values (new.id, coalesce(nullif(trim(left(new.raw_user_meta_data->>'display_name', 40)), ''), 'Cliente'));
  insert into core.user_roles(user_id) values (new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function core.handle_new_user();

create function core.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from core.user_roles where user_id = auth.uid() and role = 'admin') $$;

-- ============ catalog ============
create table catalog.products (
  id        uuid primary key default gen_random_uuid(),
  name      text not null check (length(name) between 1 and 120),
  price     numeric(10,2) not null check (price >= 0 and price < 100000000),
  stock     int not null check (stock >= 0),
  image_url text not null check (length(image_url) between 1 and 300),
  active    boolean not null default true   -- baja logica: un producto ya vendido no se borra
);
create table catalog.coupons (
  code       text primary key check (code = upper(code) and code ~ '^[A-Z0-9_-]{3,30}$'),
  percent    int not null check (percent between 1 and 100),
  expires_at timestamptz,
  max_uses   int check (max_uses > 0)
);
create function catalog.coupons_immutable() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.code <> old.code or new.percent <> old.percent then
    raise exception 'CUPON_INMUTABLE';  -- el descuento no cambia: se borra y se crea otro
  end if;
  return new;
end $$;
create trigger coupons_immutable before update on catalog.coupons
  for each row execute function catalog.coupons_immutable();

create table catalog.reviews (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references catalog.products(id) on delete cascade,
  user_id    uuid not null references core.profiles(id) on delete cascade,
  body       text not null check (length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index on catalog.reviews(product_id, created_at desc);

-- ============ sales ============
create table sales.cart_items (
  user_id    uuid not null references core.profiles(id) on delete cascade,
  product_id uuid not null references catalog.products(id) on delete cascade,
  quantity   int  not null check (quantity between 1 and 20),
  primary key (user_id, product_id)
);
create table sales.orders (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references core.profiles(id),
  status           text not null default 'pendiente' check (status in ('pendiente','pagada','no_pagada')),
  shipping_address text not null check (length(shipping_address) between 1 and 300),
  coupon_code      text references catalog.coupons(code),
  created_at       timestamptz not null default now()
);
create index on sales.orders(user_id, created_at desc);
create unique index orders_one_coupon_per_user on sales.orders(user_id, coupon_code) where coupon_code is not null;
create table sales.order_items (
  order_id   uuid not null references sales.orders(id) on delete cascade,
  product_id uuid not null references catalog.products(id),
  quantity   int  not null check (quantity between 1 and 20),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  primary key (order_id, product_id)
);

create table sales.payments (
  order_id   uuid primary key references sales.orders(id) on delete cascade,
  card_brand text not null check (card_brand in ('visa','mastercard','amex')),
  card_last4 text not null check (card_last4 ~ '^[0-9]{4}$'),
  card_holder text not null check (length(card_holder) between 2 and 60),
  exp_month  int not null check (exp_month between 1 and 12),
  exp_year   int not null check (exp_year between 2024 and 2100)
);

-- ============ audit ============
create table audit.log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  action     text not null,
  table_name text not null,
  record_id  text,
  detail     jsonb
);
create function audit.record() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  if core.is_admin() then   -- solo acciones de admin (el checkout de un cliente no se audita aca)
    insert into audit.log(actor, action, table_name, record_id, detail)
    values (auth.uid(), tg_op, tg_table_schema || '.' || tg_table_name, coalesce(r->>'id', r->>'code'),
            jsonb_build_object('old', to_jsonb(old), 'new', to_jsonb(new)));
  end if;
  return coalesce(new, old);
end $$;
create trigger audit_products after insert or update or delete on catalog.products
  for each row execute function audit.record();
create trigger audit_coupons after insert or update or delete on catalog.coupons
  for each row execute function audit.record();
create trigger audit_orders after update of status on sales.orders
  for each row when (old.status is distinct from new.status) execute function audit.record();

-- ============ RLS ============
alter table core.profiles     enable row level security;
alter table core.user_roles   enable row level security;
alter table catalog.products  enable row level security;
alter table catalog.coupons   enable row level security;
alter table catalog.reviews   enable row level security;
alter table sales.cart_items  enable row level security;
alter table sales.orders      enable row level security;
alter table sales.order_items enable row level security;
alter table sales.payments    enable row level security;
alter table audit.log         enable row level security;

create policy admin_all on core.profiles     for all to authenticated using (core.is_admin()) with check (core.is_admin());
create policy admin_all on catalog.products  for all to authenticated using (core.is_admin()) with check (core.is_admin());
create policy admin_all on catalog.coupons   for all to authenticated using (core.is_admin()) with check (core.is_admin());
create policy admin_all on catalog.reviews   for all to authenticated using (core.is_admin()) with check (core.is_admin());
create policy admin_all on sales.cart_items  for all to authenticated using (core.is_admin()) with check (core.is_admin());
create policy admin_all on sales.orders      for all to authenticated using (core.is_admin()) with check (core.is_admin());
create policy admin_all on sales.order_items for all to authenticated using (core.is_admin()) with check (core.is_admin());
create policy admin_read on audit.log        for select to authenticated using (core.is_admin());
-- el rol NO se escribe desde la API: solo lectura del propio (y admin lee todos). Se cambia por SQL.
create policy own_read   on core.user_roles  for select to authenticated using (user_id = auth.uid() or core.is_admin());

create policy own_read    on core.profiles    for select to authenticated using (id = auth.uid());
create policy public_read on catalog.products for select to anon, authenticated using (true);
create policy own_read    on sales.cart_items for select to authenticated using (user_id = auth.uid());
create policy own_read    on sales.orders     for select to authenticated using (user_id = auth.uid());
create policy admin_read  on sales.payments   for select to authenticated using (core.is_admin());
create policy own_read    on sales.payments   for select to authenticated using (
  exists (select 1 from sales.orders o where o.id = order_id and o.user_id = auth.uid()));
create policy own_read    on sales.order_items for select to authenticated using (
  exists (select 1 from sales.orders o where o.id = order_id and o.user_id = auth.uid()));
-- reseñas y cupones: sin lectura directa (reseñas por api.list_reviews; cupones solo admin)

-- ============ privilegios ============
revoke all on all tables    in schema core, catalog, sales, audit, api from public, anon, authenticated;
revoke all on all functions in schema core, catalog, sales, audit, api from public, anon, authenticated;
grant usage on schema api, core, catalog, sales, audit to authenticated;
grant usage on schema api, core, catalog to anon;
grant execute on function core.is_admin() to anon, authenticated;       -- lo usan las policies
grant select on catalog.products to anon;
grant select, insert, update, delete on catalog.products, catalog.coupons to authenticated;
grant select on core.profiles, core.user_roles, sales.cart_items, sales.orders, sales.order_items, sales.payments,
  audit.log to authenticated;

-- ============ api: vistas ============
create view api.products with (security_invoker = true) as
  select id, name, price, stock, image_url from catalog.products where active;
create view api.coupons with (security_invoker = true) as
  select code, percent, expires_at, max_uses from catalog.coupons;
create view api.profile with (security_invoker = true) as
  select p.id, p.display_name, p.address, r.role
  from core.profiles p join core.user_roles r on r.user_id = p.id where p.id = auth.uid();
create view api.cart with (security_invoker = true) as
  select c.product_id, p.name, p.price, p.image_url, p.stock, c.quantity, c.quantity * p.price as line_total
  from sales.cart_items c join catalog.products p on p.id = c.product_id and p.active where c.user_id = auth.uid();
create function sales.coupon_pct(p_code text) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce((select percent from catalog.coupons where code = p_code), 0) $$;
create view api.orders with (security_invoker = true) as
  select o.id, o.user_id, o.status, o.shipping_address, o.coupon_code, o.created_at,
         sales.coupon_pct(o.coupon_code) as discount_percent,
         t.subtotal, round(t.subtotal * (100 - sales.coupon_pct(o.coupon_code)) / 100, 2) as total,
         pm.card_brand, pm.card_last4
  from sales.orders o
  left join sales.payments pm on pm.order_id = o.id
  cross join lateral (select coalesce(sum(i.quantity * i.unit_price), 0) as subtotal
                      from sales.order_items i where i.order_id = o.id) t;
create view api.order_items with (security_invoker = true) as
  select i.order_id, i.product_id, p.name as product_name, i.quantity, i.unit_price
  from sales.order_items i join catalog.products p on p.id = i.product_id;
create view api.audit_log with (security_invoker = true) as
  select id, at, actor, action, table_name, record_id, detail from audit.log;

create function api.products_delete() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if not core.is_admin() then return null; end if;
  if exists (select 1 from sales.order_items where product_id = old.id) then
    update catalog.products set active = false where id = old.id;
  else
    delete from catalog.products where id = old.id;
  end if;
  if not found then return null; end if;   -- 0 filas afectadas: el front lo detecta
  return old;
end $$;
create trigger products_delete instead of delete on api.products
  for each row execute function api.products_delete();

-- helper interno (no expuesto): valida cupon para un usuario y devuelve su porcentaje
create function sales.coupon_percent(p_code text, p_user uuid, p_lock boolean) returns int
language plpgsql set search_path = '' as $$
declare c catalog.coupons; v_code text := upper(trim(coalesce(p_code, ''))); v_err text;
begin
  if v_code = '' then return 0; end if;
  select * into c from catalog.coupons where code = v_code;          -- sin bloquear la fila
  if not found then v_err := 'CUPON_INVALIDO';
  elsif c.expires_at is not null and c.expires_at < now() then v_err := 'CUPON_VENCIDO';
  elsif c.max_uses is not null and (select count(*) from sales.orders where coupon_code = v_code) >= c.max_uses
    then v_err := 'CUPON_AGOTADO';
  elsif exists (select 1 from sales.orders where coupon_code = v_code and user_id = p_user)
    then v_err := 'CUPON_YA_USADO';
  end if;
  if v_err is not null then
    -- anti fuerza bruta (CWE-307/770): solo se serializan los intentos del MISMO usuario; sin locks de cupon
    perform pg_advisory_xact_lock(hashtext(p_user::text));
    perform pg_sleep(1);
    raise exception '%', v_err;
  end if;
  if p_lock then   -- checkout: bloquear recien ahora (cupon valido, sin pausas) y revalidar el tope de usos
    perform 1 from catalog.coupons where code = v_code for update;
    if c.max_uses is not null and (select count(*) from sales.orders where coupon_code = v_code) >= c.max_uses
      then raise exception 'CUPON_AGOTADO'; end if;
  end if;
  return c.percent;
end $$;

-- ============ api: funciones (rpc) ============
create function api.cart_set(p_product uuid, p_quantity int) returns void
language plpgsql security definer set search_path = '' as $$
declare v_stock int;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if p_quantity is null or p_quantity <= 0 then
    delete from sales.cart_items where user_id = auth.uid() and product_id = p_product;
    return;
  end if;
  if p_quantity > 20 then raise exception 'CANTIDAD_INVALIDA'; end if;
  select stock into v_stock from catalog.products where id = p_product and active;
  if not found then raise exception 'PRODUCTO_INEXISTENTE'; end if;
  if p_quantity > v_stock then raise exception 'STOCK_INSUFICIENTE'; end if;
  insert into sales.cart_items(user_id, product_id, quantity) values (auth.uid(), p_product, p_quantity)
  on conflict (user_id, product_id) do update set quantity = excluded.quantity;
end $$;

create function api.cart_total(p_coupon text default null)
returns table(subtotal numeric, discount_percent int, total numeric)
language plpgsql security definer set search_path = '' as $$
declare v_pct int; v_sub numeric;
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  v_pct := sales.coupon_percent(p_coupon, auth.uid(), false);
  select coalesce(sum(c.quantity * p.price), 0) into v_sub
  from sales.cart_items c join catalog.products p on p.id = c.product_id and p.active where c.user_id = auth.uid();
  return query select v_sub, v_pct, round(v_sub * (100 - v_pct) / 100, 2);
end $$;

create function api.checkout(p_coupon text, p_card_brand text, p_card_last4 text, p_card_holder text,
                             p_exp_month int, p_exp_year int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_pct int; v_addr text; v_order uuid; v_code text; r record;
        v_brand text := lower(trim(coalesce(p_card_brand, '')));
        v_holder text := trim(coalesce(p_card_holder, ''));
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if v_brand not in ('visa','mastercard','amex')
     or p_card_last4 is null or p_card_last4 !~ '^[0-9]{4}$'
     or length(v_holder) not between 2 and 60 or v_holder !~ '^[[:alpha:] .''-]+$'
     or p_exp_month is null or p_exp_month not between 1 and 12 or p_exp_year is null
     or (p_exp_year, p_exp_month) < (extract(year from now())::int, extract(month from now())::int)
     or p_exp_year > extract(year from now())::int + 20
    then raise exception 'TARJETA_INVALIDA'; end if;
  select address into v_addr from core.profiles where id = auth.uid();
  if v_addr is null or v_addr = '' then raise exception 'FALTA_DIRECCION'; end if;
  delete from sales.cart_items c using catalog.products p
    where c.user_id = auth.uid() and p.id = c.product_id and not p.active;
  if not exists (select 1 from sales.cart_items where user_id = auth.uid()) then
    raise exception 'CARRITO_VACIO'; end if;
  v_pct  := sales.coupon_percent(p_coupon, auth.uid(), true);
  v_code := nullif(upper(trim(coalesce(p_coupon, ''))), '');
  insert into sales.orders(user_id, shipping_address, coupon_code)
    values (auth.uid(), v_addr, v_code) returning id into v_order;
  insert into sales.payments values (v_order, v_brand, p_card_last4, v_holder, p_exp_month, p_exp_year);
  for r in select c.product_id, c.quantity, p.price, p.stock
           from sales.cart_items c join catalog.products p on p.id = c.product_id
           where c.user_id = auth.uid() order by p.id for update of p loop
    if r.quantity > r.stock then raise exception 'STOCK_INSUFICIENTE'; end if;
    update catalog.products set stock = stock - r.quantity where id = r.product_id;
    insert into sales.order_items values (v_order, r.product_id, r.quantity, r.price);
  end loop;
  delete from sales.cart_items where user_id = auth.uid();
  return v_order;
end $$;

create function api.add_review(p_product uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_body text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if length(v_body) not between 1 and 1000 then raise exception 'RESENA_INVALIDA'; end if;
  if not exists (select 1 from catalog.products where id = p_product) then
    raise exception 'PRODUCTO_INEXISTENTE'; end if;
  if (select count(*) from catalog.reviews where user_id = auth.uid() and created_at > now() - interval '1 minute') >= 5
    then raise exception 'DEMASIADAS_RESENAS'; end if;
  insert into catalog.reviews(product_id, user_id, body) values (p_product, auth.uid(), v_body);
end $$;

create function api.list_reviews(p_product uuid, p_limit int default 20, p_offset int default 0)
returns table(id uuid, display_name text, body text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, p.display_name, r.body, r.created_at
  from catalog.reviews r join core.profiles p on p.id = r.user_id
  where r.product_id = p_product
  order by r.created_at desc
  limit least(greatest(p_limit, 1), 50) offset greatest(p_offset, 0) $$;

create function api.set_profile(p_display_name text, p_address text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text := trim(coalesce(p_display_name, '')); v_addr text := trim(coalesce(p_address, ''));
begin
  if auth.uid() is null then raise exception 'NO_AUTENTICADO'; end if;
  if length(v_name) not between 1 and 40 or length(v_addr) > 300 then raise exception 'PERFIL_INVALIDO'; end if;
  update core.profiles set display_name = v_name, address = v_addr where id = auth.uid();
end $$;

create function api.set_order_status(p_order uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not core.is_admin() then raise exception 'NO_AUTORIZADO'; end if;
  update sales.orders set status = case when p_paid then 'pagada' else 'no_pagada' end where id = p_order;
  if not found then raise exception 'PEDIDO_INEXISTENTE'; end if;
end $$;

-- ============ api: permisos ============
revoke all on all tables    in schema api, sales from public, anon, authenticated;
revoke all on all functions in schema api, sales, audit, core, catalog from public, anon, authenticated;
grant execute on function core.is_admin() to anon, authenticated;
grant execute on function sales.coupon_pct(text) to authenticated;
grant select on sales.cart_items, sales.orders, sales.order_items to authenticated;
grant select on api.products to anon;
grant select, insert, update, delete on api.products, api.coupons to authenticated;
grant select on api.profile, api.cart, api.orders, api.order_items, api.audit_log to authenticated;
grant execute on function api.list_reviews(uuid,int,int) to anon, authenticated;
grant execute on function api.cart_set(uuid,int), api.cart_total(text), api.checkout(text,text,text,text,int,int),
  api.add_review(uuid,text), api.set_profile(text,text), api.set_order_status(uuid,boolean) to authenticated;

-- ============ storage: imagenes de productos ============
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('products', 'products', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];
create policy products_admin_write on storage.objects for all to authenticated
  using (bucket_id = 'products' and core.is_admin())
  with check (bucket_id = 'products' and core.is_admin()
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$');

-- ============ datos de ejemplo ============
insert into catalog.products(name, price, stock, image_url) values
 ('Mate imperial de cuero',   38000, 15, '/images/mate-imperial-cuero.jpeg'),
 ('Mate modelo 1',            18000, 25, '/images/mate2.jpeg'),
 ('Mate modelo 2',            16500, 25, '/images/mate3.jpeg'),
 ('Termo modelo 1',           42000, 20, '/images/termo.jpeg'),
 ('Termo modelo 2',           46000, 20, '/images/termo2.jpeg'),
 ('Bombilla modelo 1',         7500, 40, '/images/bombilla.jpeg'),
 ('Bombilla modelo 2',         8200, 40, '/images/bombilla1.jpeg'),
 ('Bolso matero modelo 1',    52000, 10, '/images/bolso-matero.jpeg'),
 ('Bolso matero modelo 2',    58000, 10, '/images/bolso-matero-2.jpeg'),
 ('Yerbero y azucarero',      14500, 30, '/images/yerbero-y-azucarero.jpeg');
insert into catalog.coupons(code, percent, expires_at, max_uses) values
 ('BIENVENIDO10', 10, null, null),
 ('PICANTHON20',  20, now() + interval '30 days', 50);

-- exponer SOLO api a PostgREST
alter role authenticator set pgrst.db_schemas = 'api';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

commit;
