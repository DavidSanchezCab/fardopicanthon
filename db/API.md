# Contrato BDD ↔ front (schema `api`, único expuesto)

Proyecto Supabase: `https://qxyyamjqnemcegbstbui.supabase.co`. Solo la **anon key** en el front.
Todo lo de abajo es lo que el front puede usar. Nada de `supabase.from('tabla')` fuera de estas vistas,
y precios/totales/dueño NUNCA se mandan desde el cliente. `supabase-js` por defecto usa el schema `api`
si se crea con `createClient(url, anonKey, { db: { schema: 'api' } })`.

## Vistas (`.from('nombre')`)
| Vista | Quién | Columnas | Escritura |
|---|---|---|---|
| `products` | todos (anon incluido) | id, name, price, stock, image_url | solo admin (insert/update/delete) |
| `profile` | logueado (su fila) | id, display_name, address, **role** (`cliente`\|`admin`) | usar `set_profile` |
| `cart` | logueado (su carrito) | product_id, name, price, image_url, stock, quantity, line_total | usar `cart_set` |
| `orders` | cliente: sus pedidos · admin: todos | id, user_id, status (`pendiente`\|`pagada`\|`no_pagada`), shipping_address, coupon_code, created_at, discount_percent, subtotal, total, **card_brand, card_last4** | solo lectura (`set_order_status`) |
| `order_items` | idem | order_id, product_id, product_name, quantity, unit_price | solo lectura |
| `coupons` | solo admin | code, percent, expires_at, max_uses | admin (el `percent` no se edita: borrar y crear) |
| `audit_log` | solo admin | id, at, actor, action, table_name, record_id, detail | solo lectura |

**Borrar productos:** `.delete()` sobre `products` funciona siempre (solo admin). Si el producto ya tiene pedidos
se da de baja (desaparece del catálogo y del carrito, pero los pedidos viejos lo siguen mostrando); si no, se borra de verdad.
Si no es admin, `.delete().select()` devuelve 0 filas: tratarlo como "no se pudo".

Búsqueda: `.from('products').select('*').ilike('name', '%texto%').range(0, 19)`. Paginar siempre con `.range()`.

## Funciones (`.rpc('nombre', {...})`)
| rpc | Parámetros | Devuelve | Quién |
|---|---|---|---|
| `cart_set` | `p_product` uuid, `p_quantity` int (0 = quitar) | — | logueado |
| `cart_total` | `p_coupon` text (opcional) | `[{subtotal, discount_percent, total}]` | logueado |
| `checkout` | `p_coupon` text (opcional), `p_card_brand` (`visa`\|`mastercard`\|`amex`), `p_card_last4` (4 dígitos), `p_card_holder`, `p_exp_month`, `p_exp_year` | id del pedido (uuid), queda `pendiente` con la tarjeta cargada | logueado |
| `add_review` | `p_product` uuid, `p_body` text (1–1000) | — | logueado |
| `list_reviews` | `p_product` uuid, `p_limit` (≤50), `p_offset` | `[{id, display_name, body, created_at}]` | todos |
| `set_profile` | `p_display_name` text, `p_address` text | — | logueado |
| `set_order_status` | `p_order` uuid, `p_paid` boolean | — | solo admin |

`cart_total` con cupón inválido lanza error: así se rechaza. El checkout exige dirección cargada.

## Errores (`error.message`, mapear a texto amigable; nunca mostrar crudo otro mensaje)
`NO_AUTENTICADO`, `NO_AUTORIZADO`, `CANTIDAD_INVALIDA`, `STOCK_INSUFICIENTE`, `PRODUCTO_INEXISTENTE`,
`CUPON_INVALIDO`, `CUPON_VENCIDO`, `CUPON_AGOTADO`, `CUPON_YA_USADO`, `FALTA_DIRECCION`, `CARRITO_VACIO`,
`RESENA_INVALIDA`, `DEMASIADAS_RESENAS`, `PERFIL_INVALIDO`, `PEDIDO_INEXISTENTE`, `CUPON_INMUTABLE`, `TARJETA_INVALIDA`.
Cualquier otro error (permiso, red) → mostrar un mensaje genérico.

## Auth
Registro: `supabase.auth.signUp({ email, password, options: { data: { display_name } } })`. El rol `cliente` y
el perfil se crean solos. El rol `admin` se asigna por SQL (no hay forma desde la API). Confirmación de email activa.

## Imágenes
- `products.image_url` es una URL o ruta. Los datos de ejemplo usan rutas del sitio: `/images/<archivo>`.
  **El front debe servir estos archivos en `/images/`** (nombres sin espacios; renombrar los de `images/`):
  `mate-imperial-cuero.jpeg` (el `Gemini_Generated_Image_…`), `mate2.jpeg`, `mate3.jpeg`, `termo.jpeg`,
  `termo2.jpeg`, `bombilla.jpeg`, `bombilla1.jpeg`, `bolso-matero.jpeg` (de `bolso matero.jpeg`),
  `bolso-matero-2.jpeg` (de `bolso matero 2.jpeg`), `yerbero-y-azucarero.jpeg`.
- Subidas del admin: bucket público `products`, solo admin escribe, ≤ 2 MB, jpeg/png/webp, nombre **`<uuid>.<ext>`**
  (`crypto.randomUUID()`), y luego guardar la URL pública en `image_url`.

## Datos de ejemplo
10 productos y cupones `BIENVENIDO10` (10 %, un uso por usuario) y `PICANTHON20` (20 %, vence en 30 días, 50 usos).
Los nombres "modelo 1/2" son provisorios: el admin los renombra desde el panel.

## Pago simulado (sandbox)
El front pide los datos de tarjeta, valida formato (Luhn, vencimiento, CVV) y **descarta el número completo y el CVV**:
a la BDD solo viajan marca, últimos 4, titular y vencimiento (PCI DSS / CWE-312). Se guardan junto al pedido en la misma
transacción de `checkout`. La orden sigue `pendiente` hasta que un admin la marque pagada con `set_order_status`.
Tarjeta de prueba: `4242 4242 4242 4242`, vencimiento futuro, CVV `123`. `4000 0000 0000 0002` simula rechazo (no crea pedido).
