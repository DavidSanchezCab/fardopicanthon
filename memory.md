# memory.md — Fardo Picanthon (e-commerce, ciberseguridad)

Archivo compartido: varias personas trabajan en este repo. Hacer `git pull --rebase` antes de
empezar y antes de pushear, commits chicos, y no tocar archivos de otro sin avisar.

## Proyecto
- E-commerce con arquitectura cliente-servidor sobre Supabase (Auth, Postgres con RLS, Storage).
- Se escanea todo lo que esté online; hay que tener en cuenta vulnerabilidades MITRE (CWE).
- Consigna completa en `consigna.md` (10 funciones obligatorias; cada una que falla resta 5 pts,
  con más de 2 faltantes no se llega al podio).

## Decisiones
- **El pago es simulado.** No se integra una pasarela real. Solo la interfaz de checkout y un
  panel donde el admin confirma si la orden está "pagada" o "no pagada". La orden pasa a
  "pagada" únicamente por esa confirmación del lado del servidor (nunca por el cliente).
- Pago simulado con tarjeta: el front valida y descarta número completo y CVV; la BDD guarda solo marca, últimos 4, titular y vencimiento junto al pedido (`sales.payments`). Nunca guardar PAN ni CVV.
- Totales, descuentos de cupón y precios se calculan en el servidor, no se confían al cliente.
- RLS en todas las tablas; el rol admin se valida en servidor y en RLS.
- **Lógica en la BDD con procedures/funciones.** Todo lo que pueda resolverse en la base se hace
  ahí (funciones/procedures en Postgres, `SECURITY DEFINER` con `search_path` fijo y validando
  `auth.uid()`), y la app solo las llama con `supabase.rpc(...)`. Ejemplo: el total del carrito,
  el cupón y la creación de la orden se calculan en una función de la BDD, nunca en el cliente.
  Se les quita `EXECUTE` a `public`/`anon` y se otorga solo a `authenticated` donde corresponda.

## Estado
- Base Supabase creada y accesible, pero vacía (sin tablas, políticas, usuarios ni buckets).
- Próximo paso: esquema (profiles con rol, products, cart_items, coupons, orders, order_items,
  reviews) con RLS desde el inicio.

## Secretos
- Contraseña de la BDD y claves de Supabase NO van en el repo. Solo en `.env` / `.env.local`
  (ya ignorados por `.gitignore`). La `service_role key` nunca va en el front.

## Seguridad (CWE Top 25 + OWASP)
Todo lo online se escanea: cada feature y cada extra se revisa contra estas listas antes de subirlo.
- **CWE Top 25 (MITRE, edición 2025, la vigente):** https://cwe.mitre.org/top25/archive/2025/2025_cwe_top25.html
- **OWASP Top 10:2025 (web):** https://top10.owasp.org/2025/
- **OWASP API Security Top 10:2023** (aplica porque PostgREST/rpc de Supabase es una API pública):
  https://owasp.org/www-project-api-security/

### Lo que más aplica a este stack (Supabase + front)
- **Control de acceso** (OWASP A01, API1/API3/API5; CWE-862, 863, 284, 639):
  - RLS en todas las tablas, también las que crean extras. Ninguna política `using (true)` en
    escritura. Pedidos, carrito y perfil filtran por `auth.uid()`.
  - IDOR: nunca confiar en un `user_id` ni un `order_id` que mande el cliente; la función lo toma de
    `auth.uid()` y verifica dueño.
  - El rol vive en `profiles.role`, pero el usuario **no puede actualizar esa columna** (policy de
    update con `with check` que deje el rol igual, o mejor: rol en tabla aparte sin permiso de
    escritura, o en `app_metadata`). Nunca usar `user_metadata` para autorizar (el usuario lo edita).
  - Funciones admin: verifican rol adentro (`is_admin()`), no solo en la UI.
  - Revisar privilegios de columnas: un cliente no puede tocar `price`, `stock`, `status`, `total`.
- **Lógica de negocio** (OWASP A06, API6): precio y total desde `products` en la función; cantidad
  entera > 0 y <= stock; stock descontado en la misma transacción (`for update`); cupón validado en
  servidor (vigencia, usos máximos, uno por orden/usuario); orden "pagada" solo por función admin.
- **Inyección / XSS** (OWASP A05; CWE-79, 89, 94, 20): reseñas y dirección se muestran como texto
  (nada de `innerHTML` / `dangerouslySetInnerHTML` / `v-html`). En funciones Postgres, nada de SQL
  dinámico con concatenación; si hace falta, `format('%I', ...)` / `%L` o parámetros. Búsqueda del
  catálogo con `.ilike()` del cliente o parámetro de función, no armando filtros con texto crudo.
  Validar largo y formato de todo input (CHECK constraints en la tabla también).
- **CSRF** (CWE-352): Supabase usa JWT en header, no cookies; si se usa SSR con cookies, SameSite y
  verificar origen en acciones que cambian estado.
- **Uploads** (CWE-434, 22): bucket de imágenes con escritura solo admin (policy en
  `storage.objects`), límite de tamaño y MIME (`image/jpeg|png|webp`, nada de SVG/HTML), nombre de
  archivo generado (uuid), no el del usuario.
- **Configuración** (OWASP A02, API8): `service_role` y contraseña de la BDD solo en servidor/.env;
  en el front solo la publishable/anon key. Correr **Security Advisor** de Supabase antes de cada
  deploy. Confirmación de email activa, URLs de redirect de Auth restringidas al dominio propio.
  Headers en el hosting: CSP, `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`,
  `Referrer-Policy`, HSTS. Sin source maps ni `.env` publicados; sin listado de directorios.
- **Autenticación** (OWASP A07, API2; CWE-306): contraseña mínima fuerte en Auth, leaked password
  protection si está disponible, mensajes de error de login genéricos, rate limits de Auth activos.
- **Exposición de datos** (CWE-200, API3): vistas/funciones devuelven solo columnas necesarias
  (nada de emails de otros usuarios en reseñas; mostrar nombre visible). Vistas con
  `security_invoker = true`. Errores al cliente genéricos, sin stack traces (OWASP A10).
- **Consumo de recursos** (CWE-770, API4): rate limit en reseñas, aplicación de cupones y login;
  paginar listados (`.range()`), límite de largo en textos y de cantidad por ítem.
- **Supply chain** (OWASP A03): lockfile commiteado, `npm audit` antes del deploy, no agregar
  dependencias innecesarias.
- **Logging** (OWASP A09): tabla de auditoría para acciones admin (cambio de precio, borrado de
  producto, cambio de estado de orden).

### Checklist antes de publicar algo
1. ¿La tabla nueva tiene RLS y políticas probadas con usuario anónimo, cliente A, cliente B y admin?
2. ¿Algún dato del cliente decide precio, dueño, rol o estado? Si sí, moverlo a la función.
3. ¿Se renderiza texto de usuario como HTML en algún lado?
4. ¿Security Advisor de Supabase sin alertas? ¿Headers presentes?
