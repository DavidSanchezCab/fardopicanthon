import * as api from './api.js';
import { $, h, parametro, listado, tarjeta } from './app.js';

// El filtro busca por la primera palabra del nombre.
const TIPOS = {
  '': ['Todo', 'mate-imperial-cuero'],
  Mate: ['Mates', 'mate2'],
  Bombilla: ['Bombillas', 'bombilla'],
  Termo: ['Termos', 'termo2'],
  Bolso: ['Bolsos', 'bolso-matero'],
  Yerbero: ['Yerberos', 'yerbero-y-azucarero'],
};
const form = $('#buscar');
form.q.value = parametro('q').slice(0, 60);
let tipo = Object.hasOwn(TIPOS, parametro('tipo')) ? parametro('tipo') : '';

const cargar = listado($('#productos'), (n) => api.productos({ texto: form.q.value.trim(), tipo, n }), (p) => tarjeta(p),
  'No encontramos productos con esa búsqueda.');

function actualizar() {
  const u = new URLSearchParams();
  if (form.q.value.trim()) u.set('q', form.q.value.trim());
  if (tipo) u.set('tipo', tipo);
  history.replaceState(null, '', u.toString() ? `?${u}` : location.pathname);
  for (const b of $('#tipos').children) b.setAttribute('aria-pressed', b.value === tipo);
  $('#titulo-catalogo').textContent = tipo ? TIPOS[tipo][0] : 'Todos los productos';
  return cargar();
}
$('#tipos').append(...Object.entries(TIPOS).map(([t, [nombre, img]]) => h('button', {
  type: 'button', value: t, onclick: () => { tipo = t; actualizar(); },
}, h('span', null, nombre), h('img', { src: `images/${img}.jpeg`, alt: '', width: 900, height: 900 }))));

let espera;
form.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(actualizar, 300); });
form.addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(espera); actualizar(); });
actualizar();
