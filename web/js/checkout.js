import * as api from './api.js';
import { $, h, pesos, accion, avisarError, exigirSesion } from './app.js';
import { cupon, totales, lineas } from './resumen.js';

let nombre; // set_profile guarda nombre y dirección juntos

// Validación de la tarjeta SIMULADA en el navegador. El número completo y el CVV se descartan acá:
// a la BDD solo viajan marca, últimos 4, titular y vencimiento.
const luhn = (n) => [...n].reverse().reduce((s, c, i) => {
  let d = Number(c); if (i % 2) { d *= 2; if (d > 9) d -= 9; } return s + d; }, 0) % 10 === 0;
const marca = (n) => (/^4/.test(n) ? 'visa'
  : /^(5[1-5]|2(2[2-9][1-9]|2[3-9]|[3-6]|7[01]|720))/.test(n) ? 'mastercard'
  : /^3[47]/.test(n) ? 'amex' : null);
function leerTarjeta() {
  const num = $('#tarjeta').value.replace(/[\s-]/g, '');
  const m = $('#vence').value.trim().match(/^(0[1-9]|1[0-2])\s*\/\s*(\d{2})$/);
  const cvv = $('#cvv').value.trim();
  const mar = /^\d{13,19}$/.test(num) ? marca(num) : null;
  const titular = $('#titular').value.trim().replace(/\s+/g, ' ');
  let error = '';
  if (!mar || !luhn(num)) error = 'El número de tarjeta no es válido (aceptamos Visa, Mastercard y American Express).';
  else if (titular.length < 2) error = 'Falta el titular de la tarjeta.';
  else if (!m) error = 'El vencimiento tiene que ser MM/AA.';
  else if (!new RegExp(mar === 'amex' ? '^\\d{4}$' : '^\\d{3}$').test(cvv)) error = 'El CVV no es válido.';
  const anio = m ? 2000 + Number(m[2]) : 0, mes = m ? Number(m[1]) : 0, hoy = new Date();
  if (!error && (anio < hoy.getFullYear() || (anio === hoy.getFullYear() && mes < hoy.getMonth() + 1))) error = 'La tarjeta está vencida.';
  if (!error && num === '4000000000000002') error = 'Tarjeta rechazada (tarjeta de prueba de rechazo del sandbox).';
  $('#error-tarjeta').textContent = error;
  if (error) throw new api.ErrorVisible(error);
  const t = { marca: mar, ultimos4: num.slice(-4), titular, mes, anio };
  $('#tarjeta').value = ''; $('#cvv').value = '';   // no dejamos el número ni el CVV en pantalla ni en memoria del formulario
  return t;
}

$('#compra').addEventListener('submit', (e) => {
  e.preventDefault();
  accion($('#confirmar'), async () => {
    const direccion = $('#direccion').value.trim();
    if (!direccion) throw new api.ErrorVisible('Falta la dirección de envío.');
    const tarjeta = leerTarjeta();
    await api.guardarPerfil(nombre, direccion);
    await api.comprar(cupon.get(), tarjeta);
    cupon.set('');
    location.replace('pedidos.html?nuevo=1');
    await new Promise(() => {}); // deja el botón bloqueado mientras cambia de página
  });
});

await exigirSesion();
try {
  const [filas, p] = await Promise.all([api.carrito(), api.perfil()]);
  if (!filas.length) location.replace('carrito.html');
  else {
    const t = await totales();
    $('#direccion').value = p?.address ?? '';
    nombre = p?.display_name ?? 'Cliente';
    $('#detalle').replaceChildren(...filas.map((i) => h('li', null,
      h('span', null, `${i.quantity} × ${i.name}`), h('span', null, pesos(i.line_total)))));
    $('#totales').replaceChildren(...lineas(t));
    $('#cargando').hidden = true;
    $('#compra').hidden = false;
  }
} catch (e) {
  $('#cargando').hidden = true;
  avisarError(e);
}
