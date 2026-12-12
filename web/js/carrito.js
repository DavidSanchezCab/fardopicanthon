import * as api from './api.js';
import { $, h, pesos, foto, accion, avisar, avisarError, exigirSesion, contarCarrito } from './app.js';
import { cupon, totales, lineas } from './resumen.js';

const items = $('#items');

function fila(p) {
  // Salga bien o mal, se redibuja: la cantidad que vale es la de la BDD.
  const cambiar = async (control, cantidad) => {
    await accion(control, () => api.fijarCantidad(p.product_id, cantidad));
    await dibujar().catch(avisarError);
    contarCarrito();
  };
  const cant = h('input', { type: 'number', min: 1, max: Math.min(p.stock, api.MAX_POR_ITEM), step: 1, value: p.quantity, required: true,
    'aria-label': `Cantidad de ${p.name}`,
    onchange: () => { if (cant.reportValidity()) cambiar(cant, cant.valueAsNumber); } });
  const quitar = h('button', { type: 'button', class: 'sec', 'aria-label': `Quitar ${p.name}`,
    onclick: () => cambiar(quitar, 0) }, 'Quitar');
  return h('article', { class: 'item' },
    foto(p),
    h('div', null,
      h('h2', null, h('a', { href: `producto.html?id=${p.product_id}` }, p.name)),
      h('p', null, `${pesos(p.price)} c/u`, p.quantity > 1 && ` · ${pesos(p.line_total)}`),
      p.quantity > p.stock && h('p', { class: 'agotado' }, `Quedan ${p.stock}. Ajustá la cantidad.`)),
    cant, quitar);
}

async function dibujar() {
  const filas = await api.carrito();
  $('#resumen').hidden = !filas.length;
  if (!filas.length) {
    items.replaceChildren(h('p', { class: 'vacio' }, 'Tu carrito está vacío. ', h('a', { href: 'index.html' }, 'Ver productos')));
    return;
  }
  const t = await totales();
  items.replaceChildren(...filas.map(fila));
  $('#totales').replaceChildren(...lineas(t));
  $('#sacar').hidden = !cupon.get();
}

$('#cupon').addEventListener('submit', (e) => {
  e.preventDefault();
  const campo = $('#codigo');
  accion($('#cupon button'), async () => {
    const codigo = campo.value.trim().toUpperCase();
    if (!codigo) throw new api.ErrorVisible('Escribí un código de cupón.');
    await api.total(codigo); // la BDD acepta o rechaza el código
    cupon.set(codigo);
    campo.value = '';
    await dibujar();
    avisar('Cupón aplicado.');
  });
});
$('#sacar').addEventListener('click', () => accion($('#sacar'), async () => { cupon.set(''); await dibujar(); }));

await exigirSesion();
dibujar().catch((e) => { items.replaceChildren(); avisarError(e); });
