// Único archivo que conoce los nombres de la BDD. Contrato: db/API.md
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  db: { schema: 'api' },
  auth: { flowType: 'pkce' },
});

const GENERICO = 'No pudimos completar la operación. Probá de nuevo en un momento.';
export class ErrorVisible extends Error {}

const VENCIDA = 'Tu sesión venció. Volvé a ingresar.';
const MENSAJES = new Map(Object.entries({
  NO_AUTENTICADO: VENCIDA,
  PGRST301: VENCIDA,
  PGRST303: VENCIDA,
  NO_AUTORIZADO: 'No tenés permiso para hacer eso.',
  CANTIDAD_INVALIDA: 'Podés llevar hasta 20 unidades de cada producto.',
  STOCK_INSUFICIENTE: 'No hay stock suficiente de uno de los productos.',
  PRODUCTO_INEXISTENTE: 'Ese producto ya no está disponible.',
  CUPON_INVALIDO: 'Ese cupón no existe.',
  CUPON_VENCIDO: 'Ese cupón está vencido.',
  CUPON_AGOTADO: 'Ese cupón ya no tiene usos disponibles.',
  CUPON_YA_USADO: 'Ya usaste ese cupón en otra compra.',
  FALTA_DIRECCION: 'Falta la dirección de envío.',
  CARRITO_VACIO: 'Tu carrito está vacío.',
  RESENA_INVALIDA: 'La reseña tiene que tener entre 1 y 1000 caracteres.',
  DEMASIADAS_RESENAS: 'Publicaste varias reseñas seguidas. Esperá un minuto.',
  PERFIL_INVALIDO: 'Revisá el nombre (hasta 40 caracteres) y la dirección (hasta 300).',
  PEDIDO_INEXISTENTE: 'Ese pedido no existe.',
}));
// Nunca se muestra el mensaje crudo: lo que no está en la lista es un error genérico.
const fallo = (error) => new ErrorVisible(MENSAJES.get(error.code === 'P0001' ? error.message : error.code) ?? GENERICO);
async function pedir(consulta) {
  const { data, error, count } = await consulta;
  if (error) throw fallo(error);
  return { data, count };
}
const filas = async (consulta) => (await pedir(consulta)).data;
const pagina = async (consulta, n, tam) => {
  const { data, count } = await pedir(consulta.range(n * tam, (n + 1) * tam - 1));
  return { filas: data, hayMas: (n + 1) * tam < count };
};

// --- Sesión ---
export async function sesion() {
  const { data } = await sb.auth.getSession();
  return data.session;
}
export async function ingresar(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    throw new ErrorVisible('No pudimos ingresar. Revisá el email y la contraseña, y que la cuenta esté confirmada.');
  }
}
// Devuelve true si la cuenta ya quedó con sesión (confirmación de email apagada).
export async function registrar(email, password, nombre) {
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: { data: { display_name: nombre }, emailRedirectTo: new URL('login.html', location.href).href },
  });
  if (error?.code === 'weak_password') throw new ErrorVisible('Esa contraseña es débil. Usá una más larga y variada.');
  if (error) throw new ErrorVisible('No pudimos crear la cuenta. Revisá los datos o probá más tarde.');
  return Boolean(data.session);
}
export const salir = () => sb.auth.signOut();
export const esAdmin = async () => (await perfil())?.role === 'admin';

// --- Catálogo ---
const PRODUCTO = 'id,name,price,stock,image_url';
// Los comodines que escriba el usuario se buscan como texto común.
const literal = (t) => t.replace(/\*/g, '').replace(/[\\%_]/g, '\\$&');

export function productos({ texto = '', tipo = '', n = 0, tam = 12 } = {}) {
  let q = sb.from('products').select(PRODUCTO, { count: 'exact' });
  if (texto) q = q.ilike('name', `%${literal(texto)}%`);
  if (tipo) q = q.ilike('name', `${literal(tipo)} %`);
  return pagina(q.order('name').order('id'), n, tam);
}
export const producto = (id) => filas(sb.from('products').select(PRODUCTO).eq('id', id).maybeSingle());

// La rpc no devuelve el total: se pide una de más para saber si hay otra página.
export async function resenas(id, n = 0, tam = 10) {
  const r = await filas(sb.rpc('list_reviews', { p_product: id, p_limit: tam + 1, p_offset: n * tam }));
  return { filas: r.slice(0, tam), hayMas: r.length > tam };
}
export const agregarResena = (id, cuerpo) => filas(sb.rpc('add_review', { p_product: id, p_body: cuerpo }));

// --- Carrito y compra ---
export const MAX_POR_ITEM = 20;
export const carrito = () => filas(
  sb.from('cart').select('product_id,name,price,stock,image_url,quantity,line_total').order('name').limit(100));
export const cantidadEnCarrito = async (id) =>
  (await filas(sb.from('cart').select('quantity').eq('product_id', id).maybeSingle()))?.quantity ?? 0;
export const fijarCantidad = (id, cantidad) => filas(sb.rpc('cart_set', { p_product: id, p_quantity: cantidad }));
export const total = (cupon) => filas(sb.rpc('cart_total', { p_coupon: cupon || null }).single());
export const comprar = (cupon) => filas(sb.rpc('checkout', { p_coupon: cupon || null }));

// --- Pedidos y perfil ---
const PEDIDO = 'id,user_id,status,shipping_address,coupon_code,created_at,discount_percent,total';
async function pedidos(usuario, n, tam) {
  let q = sb.from('orders').select(PEDIDO, { count: 'exact' });
  if (usuario) q = q.eq('user_id', usuario);
  const p = await pagina(q.order('created_at', { ascending: false }).order('id'), n, tam);
  if (!p.filas.length) return p;
  const items = await filas(sb.from('order_items').select('order_id,product_id,product_name,quantity,unit_price')
    .in('order_id', p.filas.map((o) => o.id)));
  for (const o of p.filas) o.items = items.filter((i) => i.order_id === o.id);
  return p;
}
// RLS ya limita a cada cliente a lo suyo. El filtro es para que un admin no vea acá los pedidos de todos.
export const misPedidos = async (n = 0, tam = 10) => pedidos((await sesion()).user.id, n, tam);
export const perfil = () => filas(sb.from('profile').select('display_name,address,role').maybeSingle());
export const guardarPerfil = (nombre, direccion) =>
  filas(sb.rpc('set_profile', { p_display_name: nombre, p_address: direccion }));

// --- Admin (el permiso real lo aplican RLS y las funciones de la BDD) ---
export const todosLosPedidos = (n = 0, tam = 20) => pedidos(null, n, tam);
export const marcarPedido = (id, pagado) => filas(sb.rpc('set_order_status', { p_order: id, p_paid: pagado }));

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const balde = () => sb.storage.from('products');
const BASE_PUBLICA = `${SUPABASE_URL}/storage/v1/object/public/products/`;

// El tipo que informa el navegador sale de la extensión y se puede falsificar: miramos los primeros bytes.
async function tipoReal(archivo) {
  const b = new Uint8Array(await archivo.slice(0, 12).arrayBuffer());
  const es = (off, ...bytes) => bytes.every((x, i) => b[off + i] === x);
  if (es(0, 0xFF, 0xD8, 0xFF)) return 'image/jpeg';
  if (es(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return 'image/png';
  if (es(0, 0x52, 0x49, 0x46, 0x46) && es(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

async function subirImagen(archivo) {
  const tipo = await tipoReal(archivo);
  if (!tipo || tipo !== archivo.type) throw new ErrorVisible('La imagen tiene que ser JPG, PNG o WebP.');
  if (archivo.size > 2 * 1024 * 1024) throw new ErrorVisible('La imagen no puede pesar más de 2 MB.');
  const ruta = `${crypto.randomUUID()}.${EXT[tipo]}`;
  const { error } = await balde().upload(ruta, archivo, { contentType: tipo, upsert: false });
  if (error) throw new ErrorVisible('No pudimos subir la imagen.');
  return BASE_PUBLICA + ruta;
}
// Limpieza: si falla queda un archivo huérfano, no es motivo para frenar al admin.
async function borrarImagen(url) {
  if (url?.startsWith(BASE_PUBLICA)) await balde().remove([url.slice(BASE_PUBLICA.length)]).catch(() => {});
}
// RLS no da error cuando filtra: 0 filas afectadas significa que no se guardó nada.
function unaFila(datos) {
  if (!datos?.length) throw new ErrorVisible(GENERICO);
}

export async function guardarProducto(anterior, { name, price, stock }, archivo) {
  const nueva = archivo ? await subirImagen(archivo) : null;
  const fila = { name, price, stock };
  if (nueva) fila.image_url = nueva;
  try {
    const t = sb.from('products');
    unaFila(await filas((anterior ? t.update(fila).eq('id', anterior.id) : t.insert(fila)).select('id')));
  } catch (e) {
    await borrarImagen(nueva);
    throw e;
  }
  if (nueva && anterior) await borrarImagen(anterior.image_url);
}
// Si ya tiene pedidos, la BDD lo da de baja en vez de borrarlo; para el front es lo mismo.
export async function borrarProducto(p) {
  const data = await filas(sb.from('products').delete().eq('id', p.id).select('id'));
  unaFila(data);
  await borrarImagen(p.image_url);
}
