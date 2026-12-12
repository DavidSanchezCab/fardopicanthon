# Pasos manuales en el panel de Supabase (no se pueden hacer por SQL)

Proyecto `qxyyamjqnemcegbstbui`. Hacerlos antes de deployear; cada uno cierra un punto de `memory.md`.

1. **Authentication → Sign In / Providers → Email**: dejar *Confirm email* **activado**. Contraseña mínima **10**
   y requisitos (mayúsculas, números, símbolos). Activar *Leaked password protection* si el plan lo ofrece.
2. **Authentication → URL Configuration**: *Site URL* = dominio de Vercel; *Redirect URLs* = solo ese dominio
   (sin `*` ni `localhost` en producción).
3. **Authentication → Rate Limits**: dejar los límites por defecto o más bajos (sign-ups, sign-ins, emails).
4. **Project Settings → API**: copiar la **anon / publishable key** para el front. NO copiar `service_role` a ningún
   archivo del repo. Confirmar que *Exposed schemas* = `api` (ya lo dejó la migración).
5. **Advisors → Security Advisor**: correr y dejar en cero alertas. Si marca algo de `api`, avisar a David.
6. **Project Settings → Database**: cambiar la contraseña de la BDD después del evento (quedó escrita en un chat).
7. **Admin**: pasarle a David el email con el que se va a registrar el admin; se promueve con:
   `update core.user_roles set role='admin' where user_id=(select id from auth.users where email='...');`
8. **Cuentas de demo** (opcional): registrarlas por la pantalla del front y confirmar el email; evitar crearlas por SQL.
