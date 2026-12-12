"""Pruebas de seguridad/funcionales de la BDD. Todo corre en una transaccion con ROLLBACK.
Uso: PGPASSWORD=... python db/tests/test_rls.py   (requiere: pip install "psycopg[binary]")"""
import os, json, uuid, psycopg
from psycopg import errors

cn = psycopg.connect("host=db.qxyyamjqnemcegbstbui.supabase.co port=5432 dbname=postgres user=postgres sslmode=require",
                     password=os.environ["PGPASSWORD"])
A, B, ADM = "00000000-0000-0000-0000-00000000000a", "00000000-0000-0000-0000-00000000000b", "00000000-0000-0000-0000-0000000000ad"
res = []
CARD = ('visa', '4242', 'Ana Perez', 12, 2030)
def as_(role, uid=None):
    cn.execute("reset role")
    cn.execute("select set_config('request.jwt.claims', %s, true)", [json.dumps({"sub": uid, "role": role} if uid else {"role": role})])
    cn.execute(f"set local role {role}")
def q(sql, *a):
    c = cn.execute(sql, a)
    return c.fetchall() if c.description else c.rowcount
def check(name, fn, expect_error=None):
    cn.execute("savepoint t")
    try:
        out = fn(); ok = expect_error is None and out is not False; msg = out
    except Exception as e:
        ok = expect_error is not None and expect_error in str(e); msg = str(e).splitlines()[0]
    cn.execute("rollback to savepoint t")
    res.append(ok); print(("OK  " if ok else "FAIL"), name, "->", msg)

cn.execute("reset role")
for uid, mail in ((A,"a@t.com"),(B,"b@t.com"),(ADM,"adm@t.com")):
    cn.execute("insert into auth.users(id,aud,role,email,raw_user_meta_data) values (%s,'authenticated','authenticated',%s,'{\"display_name\":\"<b>Zed</b>\"}')", [uid, mail])
cn.execute("update core.user_roles set role='admin' where user_id=%s", [ADM])
prod = q("select id, stock from catalog.products order by name limit 1")[0]; pid, stock = prod

as_("anon")
check("anon lee catalogo", lambda: len(q("select * from api.products")) >= 10)
check("anon NO ve pedidos", lambda: q("select * from api.orders"), "permission denied")
check("anon NO ve cupones", lambda: q("select * from api.coupons"), "permission denied")
check("anon NO llama checkout", lambda: q("select api.checkout(null,%s,%s,%s,%s,%s)", *CARD), "permission denied")
check("anon lee resenas (rpc)", lambda: q("select * from api.list_reviews(%s)", pid) is not None)

as_("authenticated", A)
check("A: perfil", lambda: q("select role, display_name from api.profile")[0] == ("cliente", "<b>Zed</b>"))
check("A: carrito qty>stock rechazado", lambda: q("select api.cart_set(%s,%s)", pid, 21), "CANTIDAD_INVALIDA")
q("select api.cart_set(%s,2)", pid)
check("A: total carrito sin cupon", lambda: q("select subtotal,total from api.cart_total()")[0][0] == q("select 2*price from api.products where id=%s", pid)[0][0])
check("A: cupon invalido", lambda: q("select * from api.cart_total('XXX')"), "CUPON_INVALIDO")
import time
def brute():
    t=time.time()
    for _ in range(3):
        cn.execute("savepoint b")
        try: q("select * from api.cart_total('ADIVINA')")
        except Exception: cn.execute("rollback to savepoint b")
    return time.time()-t >= 3
check("A: fuerza bruta de cupones limitada (>=1s por intento)", brute)
check("A: cupon 10% valido", lambda: q("select discount_percent from api.cart_total('bienvenido10')")[0][0] == 10)
check("A: checkout sin direccion", lambda: q("select api.checkout(null,%s,%s,%s,%s,%s)", *CARD), "FALTA_DIRECCION")
q("select api.set_profile('Ana','Calle 123')")
oid = q("select api.checkout('BIENVENIDO10',%s,%s,%s,%s,%s)", *CARD)[0][0]
check("A: tarjeta invalida rechazada", lambda: q("select api.checkout(null,'visa','42x2','Ana',12,2030)"), "TARJETA_INVALIDA")
check("A: tarjeta vencida rechazada", lambda: q("select api.checkout(null,'visa','4242','Ana Perez',1,2020)"), "TARJETA_INVALIDA")
check("A: marca desconocida rechazada", lambda: q("select api.checkout(null,'discover','4242','Ana Perez',12,2030)"), "TARJETA_INVALIDA")
check("A: pedido guarda la tarjeta cargada (solo marca y ultimos 4)", lambda: q("select card_brand, card_last4 from api.orders where id=%s", oid)[0] == ("visa", "4242"))
check("A: no existe columna de numero completo ni cvv", lambda: not q("select 1 from information_schema.columns where table_schema='sales' and table_name='payments' and column_name ~* '(number|pan|cvv|cvc|security)'"))
check("A: pedido refleja direccion y total", lambda: q("select shipping_address,discount_percent from api.orders where id=%s", oid)[0] == ("Calle 123", 10))
check("A: stock descontado", lambda: q("select stock from api.products where id=%s", pid)[0][0] == stock - 2)
q("select api.cart_set(%s,1)", pid)
check("A: cupon ya usado", lambda: q("select api.checkout('BIENVENIDO10',%s,%s,%s,%s,%s)", *CARD), "CUPON_YA_USADO")
check("A: NO puede cambiarse rol", lambda: q("update core.user_roles set role='admin' where user_id=%s", A), "permission denied")
check("A: NO puede cambiar precio", lambda: q("update api.products set price=1") == 0)
check("A: NO marca pagada", lambda: q("select api.set_order_status(%s,true)", oid), "NO_AUTORIZADO")
check("A: NO borra producto", lambda: q("delete from api.products where id=%s", pid) == 0)
check("A: NO ve auditoria", lambda: q("select * from api.audit_log") == [])
q("select api.add_review(%s,%s)", pid, "<script>alert(1)</script>")
check("A: resena guardada como texto", lambda: q("select body, display_name from api.list_reviews(%s)", pid)[0][0] == "<script>alert(1)</script>")
check("A: resena vacia rechazada", lambda: q("select api.add_review(%s,'   ')", pid), "RESENA_INVALIDA")

as_("authenticated", B)
check("B: NO ve pedidos de A", lambda: q("select * from api.orders") == [])
check("B: NO ve items de A", lambda: q("select * from api.order_items") == [])
check("B: carrito propio vacio", lambda: q("select * from api.cart") == [])
check("B: NO ve perfil de A", lambda: [r[0] for r in q("select id from api.profile")] == [uuid.UUID(B)])
check("B: ve resena de A en el producto", lambda: len(q("select * from api.list_reviews(%s)", pid)) == 1)

as_("authenticated", ADM)
check("ADM: ve todos los pedidos", lambda: any(r[0] == oid for r in q("select id from api.orders")))
check("ADM: marca pagada", lambda: (q("select api.set_order_status(%s,true)", oid), q("select status from api.orders where id=%s", oid)[0][0] == "pagada")[1])
check("ADM: edita precio", lambda: (q("update api.products set price=999 where id=%s", pid) == 1 and q("select price from api.products where id=%s", pid)[0][0] == 999))
check("ADM: alta producto", lambda: q("insert into api.products(name,price,stock,image_url) values ('X',1,1,'/x.png') returning id") != [])
check("ADM: auditoria registra cambio de precio", lambda: (q("update api.products set price=777 where id=%s", pid), len(q("select * from api.audit_log where table_name='catalog.products' and action='UPDATE'")) == 1)[1])
check("ADM: auditoria registra cambio de estado", lambda: (q("select api.set_order_status(%s,false)", oid), any(r[0] == str(oid) for r in q("select record_id from api.audit_log where table_name='sales.orders'")))[1])
check("ADM: ve cupones", lambda: len(q("select * from api.coupons")) >= 2)
check("ADM: cambio de percent bloqueado", lambda: q("update api.coupons set percent=99 where code='PICANTHON20'"), "CUPON_INMUTABLE")
cn.execute("reset role")
print("\nRESULTADO:", sum(res), "/", len(res), "OK")
cn.rollback()
