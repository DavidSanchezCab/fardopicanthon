-- Pago simulado (sandbox): se registra la tarjeta "cargada" con cada pedido.
-- Se guarda SOLO marca, ultimos 4, titular y vencimiento. Nunca el numero completo ni el CVV (PCI DSS / CWE-312):
-- el front los valida y los descarta. El pedido sigue "pendiente" hasta que un admin confirme el pago.
begin;

create table sales.payments (
  order_id   uuid primary key references sales.orders(id) on delete cascade,
  card_brand text not null check (card_brand in ('visa','mastercard','amex')),
  card_last4 text not null check (card_last4 ~ '^[0-9]{4}$'),
  card_holder text not null check (length(card_holder) between 2 and 60),
  exp_month  int not null check (exp_month between 1 and 12),
  exp_year   int not null check (exp_year between 2024 and 2100)
);
alter table sales.payments enable row level security;
create policy admin_read on sales.payments for select to authenticated using (core.is_admin());
create policy own_read on sales.payments for select to authenticated using (
  exists (select 1 from sales.orders o where o.id = order_id and o.user_id = auth.uid()));
revoke all on sales.payments from public, anon, authenticated;
grant select on sales.payments to authenticated;

-- checkout ahora exige la tarjeta y la guarda en la misma transaccion que el pedido
drop function api.checkout(text);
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
revoke all on function api.checkout(text,text,text,text,int,int) from public, anon, authenticated;
grant execute on function api.checkout(text,text,text,text,int,int) to authenticated;

-- los pedidos muestran con que tarjeta se cargaron (columnas nuevas al final: no rompe a nadie)
create or replace view api.orders with (security_invoker = true) as
  select o.id, o.user_id, o.status, o.shipping_address, o.coupon_code, o.created_at,
         sales.coupon_pct(o.coupon_code) as discount_percent,
         t.subtotal, round(t.subtotal * (100 - sales.coupon_pct(o.coupon_code)) / 100, 2) as total,
         pm.card_brand, pm.card_last4
  from sales.orders o
  left join sales.payments pm on pm.order_id = o.id
  cross join lateral (select coalesce(sum(i.quantity * i.unit_price), 0) as subtotal
                      from sales.order_items i where i.order_id = o.id) t;
grant select on api.orders to authenticated;

notify pgrst, 'reload schema';
commit;
