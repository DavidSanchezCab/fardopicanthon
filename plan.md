# plan.md — E-commerce Picanthon (plan unificado y más seguro)

Combina el plan técnico (schemas + front estático hosteado) con la sección de seguridad de `memory.md` (CWE Top 25, OWASP Top 10:2025, OWASP API 2023). Donde chocan, gana lo más seguro.

## Contexto
Picanthon de ciberseguridad (Fardo). E-commerce cliente-servidor sobre Supabase que cumple las 10 funciones de `consigna.md`. Todo lo online se escanea; cada función que falla resta 5 pts y con más de 2 no se llega al podio. Debe estar **hosteado y funcional**. Pago **simulado**: checkout de mentira + el admin confirma pagada / no pagada.

Estado: BDD accesible; ya apliqué una v1 en `public` (7 tablas, RLS, rpc, bucket, 12 productos, 2 cupones). Se **reemplaza** por la v2 de abajo (solo había datos semilla). `db/schema.sql` v1 sin commitear.

## Decisiones (y cuál gana en cada choque)
| Tema | Decisión final |
|---|---|
| Front | HTML + JS vanilla estático, sin build ni Node, en **Vercel** (headers). Next.js descartado: sin Node local, más dependencias que marca el escáner, y la lógica ya vive en la BDD. |
| Lógica | Todo en funciones/procedures de la BDD (`SECURITY DEFINER`, `search_path=''`, `auth.uid()`); el front solo hace `supabase.rpc`. |
| Rol | Tabla aparte `core.user_roles` **sin permiso de escritura para clientes** (no `user_metadata`, no columna editable). |
| Email | **Confirmación activa** (gana `memory.md`). Como el SMTP por defecto de Supabase está muy limitado, se pre-crean cuentas de demo ya confirmadas por SQL y se prueba el flujo real con 1 cuenta. |
| Cupones | Con vigencia, usos máximos y 1 uso por usuario (gana `memory.md`). |
| Stock | `for update` en la misma transacción (gana `memory.md`). |
| Auditoría | Tabla `audit.log` para acciones admin (gana `memory.md`). |

## 1. BDD: schemas (BCNF, sin columnas de más)
- **`core`**: `profiles(id → auth.users, display_name, address)`, `user_roles(user_id, role in cliente|admin)`, `is_admin()`, trigger de alta (rol `cliente`, nombre visible acotado, nunca email).
- **`catalog`**: `products(id, name, price, stock, image_url)`, `coupons(code, percent, expires_at, max_uses)` (percent inmutable: se borra y recrea), `reviews(id, product_id, user_id, body, created_at)`.
- **`sales`**: `cart_items(user_id, product_id, quantity)`, `orders(id, user_id, status, shipping_address, coupon_code, created_at)`, `order_items(order_id, product_id, quantity, unit_price)`. Total y descuento **derivados** en vista (no se guardan).
- **`audit`**: `log(id, at, actor, action, table_name, record_id, detail)`; triggers en products, coupons, orders. Solo admin lee; nadie escribe salvo los triggers.
- **`api`** (único schema expuesto a PostgREST; `public` vacío; `alter role authenticator set pgrst.db_schemas='api'` + `notify pgrst,'reload config'`): vistas `security_invoker=true` con **solo las columnas necesarias** (products, reviews con `display_name`, my_cart, my_orders, orders_with_total, profile) + rpc.
- **RPC** (`EXECUTE` revocado a public/anon; concedido a `authenticated`; errores genéricos y controlados):
  `cart_set` (entero > 0, ≤ stock, ≤ máx. por ítem), `cart_total(code)`, `checkout(code)` (toma precios y dueño de la BDD, valida dirección, vigencia/usos/1 por usuario del cupón, descuenta stock con `for update`), `add_review` (largo 1–1000, tope por minuto), `set_address`, `set_order_status(order, paid)` (solo admin, audita).
- **RLS en todas las tablas**; cliente solo `select` de lo propio (pedidos, carrito, perfil) y catálogo/reseñas públicos; admin `all` vía `is_admin()`; ninguna política `using(true)` en escritura. Cupones: solo admin (el cliente los valida por rpc, no los enumera).
- **Storage** bucket `products`: solo admin escribe, público lee, ≤ 2 MB, MIME `jpeg|png|webp` (sin SVG), nombre forzado `uuid.ext` por policy.
- Listados paginados con `.range()`. Datos semilla: 12 productos con imágenes propias (no hotlink) y 2 cupones.

## 2. Front estático (`web/`)
`index` (catálogo + búsqueda `.ilike()`), `producto`, `carrito`, `checkout` (simulado), `pedidos`, `perfil`, `admin`, `login`; `js/app.js` con cliente supabase, solo **anon key**.
- Todo texto de usuario con `textContent` (nunca `innerHTML`), mensajes de error genéricos, guarda de admin en UI solo cosmética (la real es RLS + `is_admin()`).
- `supabase-js` **vendorizado y con versión fija** (sin CDN suelto), sin dependencias extra, sin source maps ni `.env` publicados.
- `vercel.json`: CSP estricta (`default-src 'self'`; `connect-src` solo el proyecto Supabase; `img-src` self + storage), `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, `Referrer-Policy`, HSTS, sin listado de directorios.

## 3. Configuración Supabase
Auth: confirmación de email ON, contraseña mínima fuerte (≥ 10), leaked-password protection si el plan lo permite, rate limits de Auth activos, mensajes de login genéricos, Site URL y Redirect URLs **solo** el dominio de Vercel. Correr **Security Advisor** antes de cada deploy y dejarlo sin alertas.

## 4. Orden de trabajo (~1 h)
1. Migración v2 + borrar lo de `public` (15 min).
2. Pruebas SQL en transacción con rollback y 4 perfiles: anónimo, cliente A, cliente B, admin (10 min).
3. Front de las 10 funciones (25 min).
4. `vercel.json` + deploy + Auth URLs + Security Advisor (10 min).
5. Commit/push con `git pull --rebase` antes (repo compartido).

## Verificación
- **Las 10 funciones** recorridas en la URL hosteada (cliente y admin).
- **Ataques rápidos:** cliente llama `set_order_status` (falla); lee pedido ajeno (0 filas); manda precio/total/`user_id` (ignorado); se auto-asigna rol admin (falla); reseña con `<script>` (se ve como texto); sube `.html`/SVG o archivo > 2 MB al bucket (rechazado); cupón vencido, agotado, repetido e inválido (rechazados); carrito con cantidad > stock (rechazado); checkout sin dirección (rechazado).
- **Checklist de `memory.md`:** RLS probada con los 4 perfiles, nada del cliente decide precio/dueño/rol/estado, sin texto de usuario como HTML, Security Advisor y headers OK.

## Necesito del equipo
`anon key` (Project Settings → API), acceso a Vercel (o que hagan el deploy) y el email del admin.
