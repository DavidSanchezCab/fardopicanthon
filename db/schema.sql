-- Esquema e-commerce (BCNF). Logica en funciones; cliente solo lee, escribe via rpc.
begin;

create table public.profiles (
  id      uuid primary key references auth.users(id) on delete cascade,
  role    text not null default 'cliente' check (role in ('cliente','admin')),
  address text not null default '' check (length(address) <= 300)
);
create table public.products (
  id        uuid primary key default gen_random_uuid(),
  name      text not null check (length(name) between 1 and 120),
  price     numeric(10,2) not null check (price >= 0),
  stock     int not null check (stock >= 0),
  image_url text not null
);
create table public.coupons (
  code    text primary key check (code = upper(code) and length(code) between 3 and 30),
  percent int not null check (percent between 1 and 100)
);
create table public.cart_items (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  quantity   int  not null check (quantity > 0),
  primary key (user_id, product_id)
);
create table public.orders (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id),
  status           text not null default 'pendiente' check (status in ('pendiente','pagada','no_pagada')),
  shipping_address text not null,
  discount_percent int  not null default 0 check (discount_percent between 0 and 100),
  created_at       timestamptz not null default now()
);
create table public.order_items (
  order_id   uuid not null references public.orders(id) on delete cascade,
  product_id uuid not null references public.products(id),
  quantity   int  not null check (quantity > 0),
  unit_price numeric(10,2) not null check (unit_price >= 0),
  primary key (order_id, product_id)
);
create table public.reviews (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (length(body) between 1 and 1000)
);
create index on public.reviews(product_id);
create index on public.orders(user_id);

-- alta automatica de perfil con rol cliente
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin insert into public.profiles(id) values (new.id); return new; end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;

-- total de orden (derivado, no se guarda)
create view public.orders_with_total with (security_invoker = true) as
select o.*, round(coalesce(sum(i.quantity * i.unit_price),0) * (100 - o.discount_percent) / 100, 2) as total
from public.orders o left join public.order_items i on i.order_id = o.id
group by o.id;

-- RLS
alter table public.profiles    enable row level security;
alter table public.products    enable row level security;
alter table public.coupons     enable row level security;
alter table public.cart_items  enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
alter table public.reviews     enable row level security;

create policy admin_all on public.profiles    for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.products    for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.coupons     for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.cart_items  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.orders      for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.order_items for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.reviews     for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy own_read on public.profiles   for select to authenticated using (id = auth.uid());
create policy public_read on public.products for select to anon, authenticated using (true);
create policy public_read on public.reviews  for select to anon, authenticated using (true);
create policy own_read on public.cart_items for select to authenticated using (user_id = auth.uid());
create policy own_read on public.orders     for select to authenticated using (user_id = auth.uid());
create policy own_read on public.order_items for select to authenticated using (
  exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));

-- privilegios de tabla: anon solo lee catalogo y resenas
revoke all on all tables in schema public from anon, authenticated;
grant select on public.products, public.reviews to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- funciones (rpc): el cliente escribe solo por aca
create function public.set_address(p_address text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  update public.profiles set address = left(trim(p_address), 300) where id = auth.uid();
end $$;

create function public.cart_set(p_product uuid, p_qty int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if p_qty <= 0 then
    delete from public.cart_items where user_id = auth.uid() and product_id = p_product;
  else
    insert into public.cart_items(user_id, product_id, quantity) values (auth.uid(), p_product, p_qty)
    on conflict (user_id, product_id) do update set quantity = excluded.quantity;
  end if;
end $$;

create function public.cart_total(p_code text default null)
returns table(subtotal numeric, discount_percent int, total numeric)
language plpgsql security definer set search_path = '' as $$
declare v_pct int := 0; v_sub numeric;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if p_code is not null and trim(p_code) <> '' then
    select percent into v_pct from public.coupons where code = upper(trim(p_code));
    if not found then raise exception 'Cupon invalido'; end if;
  end if;
  select coalesce(sum(c.quantity * p.price),0) into v_sub
  from public.cart_items c join public.products p on p.id = c.product_id where c.user_id = auth.uid();
  return query select v_sub, v_pct, round(v_sub * (100 - v_pct) / 100, 2);
end $$;

create function public.checkout(p_code text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_pct int := 0; v_addr text; v_order uuid; r record;
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  if p_code is not null and trim(p_code) <> '' then
    select percent into v_pct from public.coupons where code = upper(trim(p_code));
    if not found then raise exception 'Cupon invalido'; end if;
  end if;
  select address into v_addr from public.profiles where id = auth.uid();
  if v_addr = '' then raise exception 'Falta la direccion de envio'; end if;
  if not exists (select 1 from public.cart_items where user_id = auth.uid()) then
    raise exception 'Carrito vacio'; end if;
  insert into public.orders(user_id, shipping_address, discount_percent)
    values (auth.uid(), v_addr, v_pct) returning id into v_order;
  for r in select c.product_id, c.quantity, p.price from public.cart_items c
           join public.products p on p.id = c.product_id where c.user_id = auth.uid() loop
    update public.products set stock = stock - r.quantity where id = r.product_id and stock >= r.quantity;
    if not found then raise exception 'Sin stock suficiente'; end if;
    insert into public.order_items values (v_order, r.product_id, r.quantity, r.price);
  end loop;
  delete from public.cart_items where user_id = auth.uid();
  return v_order;
end $$;

create function public.add_review(p_product uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'No autenticado'; end if;
  insert into public.reviews(product_id, user_id, body) values (p_product, auth.uid(), trim(p_body));
end $$;

create function public.set_order_status(p_order uuid, p_paid boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado'; end if;
  update public.orders set status = case when p_paid then 'pagada' else 'no_pagada' end where id = p_order;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.set_address(text), public.cart_set(uuid,int), public.cart_total(text),
  public.checkout(text), public.add_review(uuid,text), public.set_order_status(uuid,boolean) to authenticated;

-- Storage: imagenes de productos (admin escribe, lectura publica, solo imagenes <= 2MB)
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('products','products', true, 2097152, array['image/jpeg','image/png','image/webp']);
create policy products_admin_write on storage.objects for all to authenticated
  using (bucket_id = 'products' and public.is_admin()) with check (bucket_id = 'products' and public.is_admin());

-- Datos de ejemplo: 12 productos y 2 cupones
insert into public.products(name, price, stock, image_url)
select n, p, 20, 'https://picsum.photos/seed/' || replace(lower(n),' ','-') || '/400/300'
from (values ('Remera negra',8500),('Buzo canguro',22000),('Jean clasico',28000),('Zapatillas urbanas',45000),
 ('Gorra visera',6000),('Mochila 20L',19000),('Campera de abrigo',52000),('Medias pack x3',4500),
 ('Cinturon de cuero',9500),('Short deportivo',11000),('Bufanda de lana',7500),('Billetera',13000)) t(n,p);
insert into public.coupons values ('BIENVENIDO10',10),('PICANTHON20',20);

commit;
