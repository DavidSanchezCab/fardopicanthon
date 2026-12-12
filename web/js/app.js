// Piezas comunes de la interfaz. Todo texto entra como nodo de texto: nunca innerHTML.
import * as api from './api.js';

export const $ = (sel) => document.querySelector(sel);

export function h(tag, props, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...hijos.flat().filter((x) => x != null && x !== false));
  return el;
}

const PESOS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });
const FECHA = new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
export const pesos = (n) => PESOS.format(n);
export const fecha = (iso) => FECHA.format(new Date(iso));

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const parametro = (nombre) => new URLSearchParams(location.search).get(nombre) ?? '';
export const uuidDeLaUrl = (nombre) => (UUID.test(parametro(nombre)) ? parametro(nombre) : null);

let cierre;
export function avisar(texto, tipo = 'ok') {
  const a = $('#aviso');
  a.className = tipo;
  a.textContent = texto;
  clearTimeout(cierre);
  if (texto) cierre = setTimeout(() => { a.textContent = ''; }, 8000);
}
export function avisarError(e) {
  avisar(e instanceof api.ErrorVisible ? e.message : 'Algo salió mal. Probá de nuevo.', 'error');
}
// Corre una acción con el control bloqueado (evita el doble envío). Devuelve si salió bien.
export async function accion(control, fn) {
  if (control.disabled) return false;
  control.disabled = true;
  avisar('');
  try {
    await fn();
    return true;
  } catch (e) {
    avisarError(e);
    return false;
  } finally { control.disabled = false; }
}

// Solo volvemos a páginas propias (evita open redirect).
const PROPIA = /^(index|producto|carrito|checkout|pedidos|perfil|admin)\.html(\?id=[0-9a-f-]{36})?$/i;
export const volverA = () => (PROPIA.test(parametro('next')) ? parametro('next') : 'index.html');
export const urlLogin = () =>
  `login.html?next=${encodeURIComponent((location.pathname.split('/').pop() || 'index.html') + location.search)}`;

// Devuelve la sesión, o manda al login y no resuelve nunca.
export async function exigirSesion() {
  const s = await api.sesion();
  if (s) return s;
  location.replace(urlLogin());
  return new Promise(() => {});
}

// La BDD guarda "/images/x.jpeg": se usa relativa para que ande aunque web/ no sea la raíz del sitio.
const rutaFoto = (url) => url.replace(/^\/images\//, 'images/');
// Las fotos propias tienen fondo blanco y se funden con el color del marco (clase recorte). Las que sube el admin, no.
export const foto = (p, props) => h('span', { class: 'marco' }, h('img', {
  src: rutaFoto(p.image_url), alt: p.name, width: 900, height: 900,
  class: p.image_url.startsWith('/images/') && 'recorte', ...props,
}));
export const tarjeta = (p, titulo = 'h3') => h('a', { class: 'producto', href: `producto.html?id=${p.id}` },
  foto(p, { loading: 'lazy' }),
  h(titulo, null, p.name),
  h('p', null, h('strong', null, pesos(p.price)), p.stock < 1 && h('span', { class: 'agotado' }, 'Sin stock')));

const MARCAS = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express' };
const ESTADOS = { pendiente: 'Pendiente de pago', pagada: 'Pagada', no_pagada: 'No pagada' };
export function tarjetaPedido(o, cliente, ...extra) {
  return h('article', { class: 'pedido' },
    h('header', null,
      h('h2', null, `Pedido ${o.id.slice(0, 8)}`),
      h('span', { class: `estado ${o.status in ESTADOS ? o.status : ''}` }, ESTADOS[o.status] ?? o.status)),
    h('p', { class: 'suave' }, fecha(o.created_at), cliente && ` · Cliente ${o.user_id.slice(0, 8)}`),
    h('ul', null, o.items.map((i) => h('li', null,
      h('span', null, `${i.quantity} × ${i.product_name}`), h('span', null, `${pesos(i.unit_price)} c/u`)))),
    h('p', null, h('strong', null, 'Envío a: '), o.shipping_address),
    o.card_last4 && h('p', null, h('strong', null, 'Tarjeta: '), `${MARCAS[o.card_brand] ?? 'Tarjeta'} terminada en ${o.card_last4} (pago simulado)`),
    o.discount_percent > 0 && h('p', null, h('strong', null, 'Cupón: '), `${o.coupon_code ?? ''} (−${o.discount_percent}%)`),
    h('p', { class: 'total' }, h('span', null, 'Total'), h('strong', null, pesos(o.total))),
    extra);
}

// Listado con "Ver más". cargar(n) → { filas, hayMas }. Devuelve la función que lo (re)inicia.
export function listado(cont, cargar, dibujar, vacio) {
  let turno = 0;
  return async function reiniciar() {
    const mio = ++turno;
    let n = 0;
    const mas = h('button', { type: 'button', class: 'sec mas', onclick: () => accion(mas, traer) }, 'Ver más');
    async function traer() {
      const { filas, hayMas } = await cargar(n);
      if (mio !== turno) return; // llegó tarde: ya hay otra búsqueda en curso
      if (n === 0) {
        cont.parentElement.querySelectorAll(':scope > .mas').forEach((b) => b.remove());
        cont.replaceChildren(...(filas.length ? [] : [h('p', { class: 'vacio' }, vacio)]));
      }
      cont.append(...filas.map(dibujar));
      n += 1;
      if (hayMas) cont.after(mas);
      else mas.remove();
    }
    try { await traer(); } catch (e) {
      if (mio !== turno) return;
      cont.replaceChildren();
      avisarError(e);
    }
  };
}

// Unidades en el carrito, al lado del link. Si falla, simplemente no se muestra.
export async function contarCarrito() {
  const items = await api.carrito().catch(() => []);
  const n = items.reduce((suma, i) => suma + i.quantity, 0);
  $('#cuenta').textContent = n;
  $('#cuenta').hidden = !n;
}

async function encabezado() {
  const pagina = location.pathname.split('/').pop() || 'index.html';
  const link = (href, texto) => h('a', { href, 'aria-current': href === pagina && 'page' }, texto);
  const nav = $('#nav');
  if (!await api.sesion()) {
    nav.replaceChildren(link('index.html', 'Tienda'), link('login.html', 'Ingresar'));
    return;
  }
  const salir = h('button', { type: 'button', onclick: () => accion(salir, async () => {
    sessionStorage.clear();
    await api.salir();
    location.assign('index.html');
  }) }, 'Salir');
  const perfil = link('perfil.html', 'Perfil');
  nav.replaceChildren(link('index.html', 'Tienda'), link('pedidos.html', 'Mis pedidos'), perfil, salir);
  contarCarrito();
  if (await api.esAdmin().catch(() => false)) perfil.after(link('admin.html', 'Admin'));
}
encabezado();
