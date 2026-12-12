"""Recorrido E2E contra la API REAL (PostgREST + Auth) con usuarios temporales que se borran al final.
Uso: PGPASSWORD=... SUPABASE_ANON_KEY=... python db/tests/test_e2e_api.py"""
import os, sys, json, uuid, urllib.request, urllib.error, psycopg
URL = "https://qxyyamjqnemcegbstbui.supabase.co"; KEY = os.environ["SUPABASE_ANON_KEY"]
cn = psycopg.connect("host=db.qxyyamjqnemcegbstbui.supabase.co port=5432 dbname=postgres user=postgres sslmode=require",
                     password=os.environ["PGPASSWORD"], autocommit=True)
def http(method, path, body=None, token=None, extra=None):
    h = {"apikey": KEY, "Content-Type": "application/json", "Accept-Profile": "api", "Content-Profile": "api"}
    if token: h["Authorization"] = "Bearer " + token
    h.update(extra or {})
    r = urllib.request.Request(URL + path, method=method, headers=h, data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(r, timeout=20) as f: t = f.read().decode(); return f.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
res = []
CARD = {'p_card_brand': 'visa', 'p_card_last4': '4242', 'p_card_holder': 'Ana Perez', 'p_exp_month': 12, 'p_exp_year': 2030}
def check(name, cond, info=""):
    res.append(bool(cond)); print("OK  " if cond else "FAIL", name, "" if cond else f"-> {info}")
def msg(b): return (b or {}).get("message", "") if isinstance(b, dict) else str(b)

PW = "Tmp-" + uuid.uuid4().hex + "!"
ids = {k: str(uuid.uuid4()) for k in ("cli", "adm")}
mails = {"cli": f"e2e-{ids['cli'][:8]}@example.test", "adm": f"e2e-{ids['adm'][:8]}@example.test"}
stock0 = dict(cn.execute("select id::text, stock from catalog.products").fetchall())
try:
    for k in ids:   # usuarios temporales ya confirmados (como si hubieran confirmado el email)
        cn.execute("""insert into auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
          raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change)
          values ('00000000-0000-0000-0000-000000000000',%s,'authenticated','authenticated',%s,crypt(%s,gen_salt('bf')),now(),
          '{"provider":"email","providers":["email"]}','{"display_name":"E2E"}',now(),now(),'','','','')""", [ids[k], mails[k], PW])
        cn.execute("""insert into auth.identities(provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
          values (%s,%s,%s,'email',now(),now(),now())""", [ids[k], ids[k], json.dumps({"sub": ids[k], "email": mails[k], "email_verified": True})])
    cn.execute("update core.user_roles set role='admin' where user_id=%s", [ids["adm"]])
    tok = {}
    for k in ids:
        s, b = http("POST", "/auth/v1/token?grant_type=password", {"email": mails[k], "password": PW}); check(f"login {k}", s == 200 and "access_token" in b, b)
        tok[k] = b["access_token"]
    s, b = http("POST", "/auth/v1/token?grant_type=password", {"email": mails["cli"], "password": "mala"}); check("login con clave mala rechazado", s == 400, s)

    # --- anonimo
    s, prods = http("GET", "/rest/v1/products?select=*&order=name"); check("1 anon ve catalogo >=10", s == 200 and len(prods) >= 10, prods)
    s, b = http("GET", "/rest/v1/products?name=ilike.*termo*&select=name"); check("2 busqueda devuelve resultados", s == 200 and len(b) >= 1, b)
    s, b = http("GET", "/rest/v1/orders"); check("anon NO ve pedidos", s in (401, 403) or b == [], (s, b))
    s, b = http("POST", "/rest/v1/rpc/checkout", dict(CARD, p_coupon=None)); check("anon NO hace checkout", s in (401, 403), (s, b))
    s, b = http("GET", "/rest/v1/profiles", extra={"Accept-Profile": "core"}); check("schema core NO expuesto", s in (400, 401, 403, 404, 406), (s, b))
    s, b = http("GET", "/rest/v1/products", extra={"Accept-Profile": "public"}); check("schema public NO expuesto", s in (400, 401, 403, 404, 406), (s, b))
    s, b = http("GET", "/rest/v1/users", extra={"Accept-Profile": "auth"}); check("schema auth NO expuesto", s in (400, 401, 403, 404, 406), (s, b))
    pid = prods[0]["id"]; price = float(prods[0]["price"])

    # --- cliente
    c = tok["cli"]
    s, b = http("GET", "/rest/v1/profile", token=c); check("perfil: rol cliente", s == 200 and b[0]["role"] == "cliente", b)
    s, b = http("POST", "/rest/v1/rpc/cart_set", {"p_product": pid, "p_quantity": 2}, c); check("4 carrito: agregar", s in (200, 204), b)
    s, b = http("POST", "/rest/v1/rpc/cart_set", {"p_product": pid, "p_quantity": 3}, c); check("4 carrito: cambiar cantidad", s in (200, 204), b)
    s, b = http("GET", "/rest/v1/cart?select=quantity,line_total", token=c); check("4 carrito: total de linea del servidor", s == 200 and b[0]["quantity"] == 3 and abs(float(b[0]["line_total"]) - 3 * price) < .01, b)
    s, b = http("POST", "/rest/v1/rpc/cart_total", {"p_coupon": None}, c); check("4 total del servidor", s == 200 and abs(float(b[0]["total"]) - 3 * price) < .01, b)
    s, b = http("POST", "/rest/v1/rpc/cart_total", {"p_coupon": "bienvenido10"}, c); check("5 cupon valido aplica 10%", s == 200 and abs(float(b[0]["total"]) - 2.7 * price) < .01, b)
    s, b = http("POST", "/rest/v1/rpc/cart_total", {"p_coupon": "NOEXISTE"}, c); check("5 cupon invalido rechazado", s >= 400 and "CUPON_INVALIDO" in msg(b), b)
    s, b = http("POST", "/rest/v1/rpc/checkout", dict(CARD, p_coupon=None), c); check("checkout sin direccion rechazado", s >= 400 and "FALTA_DIRECCION" in msg(b), b)
    s, b = http("POST", "/rest/v1/rpc/checkout", dict(CARD, p_coupon=None, p_card_last4="12"), c); check("tarjeta con datos invalidos rechazada", s >= 400 and "TARJETA_INVALIDA" in msg(b), b)
    s, b = http("POST", "/rest/v1/rpc/checkout", dict(CARD, p_coupon=None, p_exp_year=2020), c); check("tarjeta vencida rechazada", s >= 400 and "TARJETA_INVALIDA" in msg(b), b)
    s, b = http("POST", "/rest/v1/rpc/set_profile", {"p_display_name": "Cliente E2E", "p_address": "Calle Falsa 123"}, c); check("8 perfil: guardar direccion", s in (200, 204), b)
    s, oid = http("POST", "/rest/v1/rpc/checkout", dict(CARD, p_coupon="BIENVENIDO10"), c); check("6 checkout crea pedido", s == 200 and isinstance(oid, str), oid)
    s, b = http("GET", f"/rest/v1/orders?id=eq.{oid}", token=c); o = b[0] if s == 200 and b else {}
    check("7 mis pedidos: pendiente, direccion y total", o.get("status") == "pendiente" and o.get("shipping_address") == "Calle Falsa 123" and abs(float(o.get("total", 0)) - 2.7 * price) < .01, b)
    s, b = http("GET", f"/rest/v1/orders?id=eq.{oid}&select=card_brand,card_last4,status", token=c); check("pago simulado: tarjeta cargada (marca y ultimos 4) y pedido pendiente", s == 200 and b == [{"card_brand": "visa", "card_last4": "4242", "status": "pendiente"}], b)
    s, b = http("POST", "/rest/v1/rpc/set_order_status", {"p_order": oid, "p_paid": True}, c); check("cliente NO marca pagada", s >= 400 and "NO_AUTORIZADO" in msg(b), b)
    s, b = http("PATCH", f"/rest/v1/orders?id=eq.{oid}", {"status": "pagada"}, c); check("cliente NO edita pedido directo", s >= 400 or b in ([], None), (s, b))
    s, b = http("PATCH", f"/rest/v1/products?id=eq.{pid}", {"price": 1}, c, {"Prefer": "return=representation"}); check("cliente NO cambia precio", s in (401, 403) or b == [], (s, b))
    s, b = http("PATCH", f"/rest/v1/profile", {"role": "admin"}, c); check("cliente NO se hace admin", s >= 400 or b in ([], None), (s, b))
    s, b = http("POST", "/rest/v1/rpc/add_review", {"p_product": pid, "p_body": "<img src=x onerror=alert(1)>"}, c); check("9 reseña publicada", s in (200, 204), b)
    s, b = http("POST", "/rest/v1/rpc/list_reviews", {"p_product": pid}); check("9 reseña visible (anon) y como texto", s == 200 and b[0]["body"] == "<img src=x onerror=alert(1)>" and "email" not in b[0], b)
    s, b = http("GET", "/rest/v1/coupons", token=c); check("cliente NO lista cupones", s == 200 and b == [] or s in (401, 403), (s, b))
    s, b = http("GET", "/rest/v1/audit_log", token=c); check("cliente NO ve auditoria", b == [] or s in (401, 403), (s, b))

    # --- admin
    a = tok["adm"]
    s, b = http("GET", "/rest/v1/orders", token=a); check("12 admin ve pedidos de todos", s == 200 and any(x["id"] == oid for x in b), b)
    s, b = http("POST", "/rest/v1/rpc/set_order_status", {"p_order": oid, "p_paid": True}, a); check("12 admin marca pagada", s in (200, 204), b)
    s, b = http("GET", f"/rest/v1/orders?id=eq.{oid}&select=status", token=c); check("cliente ve su pedido pagado", b and b[0]["status"] == "pagada", b)
    s, b = http("POST", "/rest/v1/products", {"name": "E2E temporal", "price": 1, "stock": 1, "image_url": "/images/mate2.jpeg"}, a, {"Prefer": "return=representation"}); check("12 admin alta producto", s == 201, b)
    npid = b[0]["id"] if s == 201 else None
    s, b = http("PATCH", f"/rest/v1/products?id=eq.{npid}", {"price": 5}, a, {"Prefer": "return=representation"}); check("12 admin cambia precio", s == 200 and b and float(b[0]["price"]) == 5, b)
    s, b = http("DELETE", f"/rest/v1/products?id=eq.{npid}", None, a, {"Prefer": "return=representation"}); check("12 admin borra producto", s == 200 and b, b)
    s, b = http("GET", "/rest/v1/audit_log?select=action,table_name", token=a); check("auditoria visible al admin", s == 200 and len(b) >= 3, b)

    # --- punto 2: un usuario que reintenta un cupon ya usado NO debe frenar a otro que lo usa
    import threading, time
    def hammer():
        for _ in range(2): http("POST", "/rest/v1/rpc/cart_total", {"p_coupon": "BIENVENIDO10"}, c)
    th = [threading.Thread(target=hammer) for _ in range(4)]
    [t.start() for t in th]; time.sleep(0.4)
    t0 = time.time(); s, b = http("POST", "/rest/v1/rpc/cart_total", {"p_coupon": "BIENVENIDO10"}, a); dt = time.time() - t0
    check("cupon: otro usuario NO se traba mientras otro martilla", s == 200 and dt < 0.9, (s, dt, b))
    [t.join() for t in th]
    # --- punto 1: borrar un producto YA VENDIDO (baja logica, conserva historial)
    s, b = http("DELETE", f"/rest/v1/products?id=eq.{pid}", None, c, {"Prefer": "return=representation"}); check("cliente NO borra producto", s in (401, 403) or b == [], (s, b))
    s, b = http("DELETE", f"/rest/v1/products?id=eq.{pid}", None, a, {"Prefer": "return=representation"}); check("10 admin borra producto YA VENDIDO", s == 200 and b and b[0]["id"] == pid, (s, b))
    s, b = http("GET", f"/rest/v1/products?id=eq.{pid}", token=a); check("producto vendido sale del catalogo", s == 200 and b == [], b)
    s, b = http("GET", f"/rest/v1/order_items?order_id=eq.{oid}&select=product_name,quantity", token=c); check("el pedido conserva el producto borrado", s == 200 and b and b[0]["product_name"], b)
    s, b = http("POST", "/rest/v1/rpc/cart_set", {"p_product": pid, "p_quantity": 1}, c); check("no se puede agregar un producto dado de baja", s >= 400 and "PRODUCTO_INEXISTENTE" in msg(b), b)
    # subida de imagen: cliente NO, admin SI (jpg ok, html/svg no)
    def up(tok_, name, ctype, data=b"\xff\xd8\xff\xe0fake"):
        r = urllib.request.Request(f"{URL}/storage/v1/object/products/{name}", method="POST", data=data,
              headers={"apikey": KEY, "Authorization": "Bearer " + tok_, "Content-Type": ctype})
        try:
            with urllib.request.urlopen(r, timeout=20) as f: return f.status
        except urllib.error.HTTPError as e: return e.code
    good = str(uuid.uuid4()) + ".jpg"
    check("cliente NO sube imagen", up(c, str(uuid.uuid4()) + ".jpg", "image/jpeg") >= 400)
    check("admin sube jpg con nombre uuid", up(a, good, "image/jpeg") == 200)
    check("admin NO sube html", up(a, str(uuid.uuid4()) + ".html", "text/html", b"<script>1</script>") >= 400)
    check("admin NO sube svg", up(a, str(uuid.uuid4()) + ".svg", "image/svg+xml", b"<svg onload=alert(1)>") >= 400)
    check("admin NO sube nombre no-uuid", up(a, "evil.jpg", "image/jpeg") >= 400)
finally:
    cn.execute("update catalog.products set active=true")
    cn.execute("delete from audit.log where actor in (%s,%s)", [ids["cli"], ids["adm"]])
    cn.execute("delete from storage.objects where bucket_id='products' and owner_id in (%s,%s)", [ids["cli"], ids["adm"]]) if False else None
    cn.execute("delete from catalog.reviews where user_id in (%s,%s)", [ids["cli"], ids["adm"]])
    cn.execute("delete from sales.orders where user_id in (%s,%s)", [ids["cli"], ids["adm"]])
    for pid_, st in stock0.items(): cn.execute("update catalog.products set stock=%s where id=%s", [st, pid_])
    cn.execute("delete from auth.users where id in (%s,%s)", [ids["cli"], ids["adm"]])
    print("limpieza OK; usuarios restantes:", cn.execute("select count(*) from auth.users").fetchone()[0])
print("\nRESULTADO E2E:", sum(res), "/", len(res), "OK"); sys.exit(0 if all(res) else 1)
