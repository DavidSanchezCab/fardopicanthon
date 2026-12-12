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
