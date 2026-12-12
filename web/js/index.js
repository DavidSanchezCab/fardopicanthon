import * as api from './api.js';
import { $, h, pesos, foto, parametro, listado } from './app.js';

const TIPOS = ['Mate', 'Bombilla', 'Termo', 'Bolso', 'Yerbero'];
const form = $('#buscar');
form.q.value = parametro('q').slice(0, 60);
let tipo = TIPOS.includes(parametro('tipo')) ? parametro('tipo') : '';

const tarjeta = (p) => h('a', { class: 'producto', href: `producto.html?id=${p.id}` },
  foto(p, { loading: 'lazy' }),
  h('h2', null, p.name),
  h('p', null, h('strong', null, pesos(p.price)), p.stock < 1 && h('span', { class: 'agotado' }, 'Sin stock')));

const cargar = listado($('#productos'), (n) => api.productos({ texto: form.q.value.trim(), tipo, n }), tarjeta,
  'No encontramos productos con esa búsqueda.');

function actualizar() {
  const u = new URLSearchParams();
  if (form.q.value.trim()) u.set('q', form.q.value.trim());
  if (tipo) u.set('tipo', tipo);
  history.replaceState(null, '', u.toString() ? `?${u}` : location.pathname);
  for (const b of $('#tipos').children) b.setAttribute('aria-pressed', b.value === tipo);
  return cargar();
}
$('#tipos').append(...['', ...TIPOS].map((t) => h('button', {
  type: 'button', value: t, onclick: () => { tipo = t; actualizar(); },
}, t || 'Todo')));

let espera;
form.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(actualizar, 300); });
form.addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(espera); actualizar(); });
actualizar();
