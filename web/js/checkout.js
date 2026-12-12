import * as api from './api.js';
import { $, h, pesos, accion, avisarError, exigirSesion } from './app.js';
import { cupon, totales, lineas } from './resumen.js';

let nombre; // set_profile guarda nombre y dirección juntos

$('#compra').addEventListener('submit', (e) => {
  e.preventDefault();
  accion($('#confirmar'), async () => {
    const direccion = $('#direccion').value.trim();
    if (!direccion) throw new api.ErrorVisible('Falta la dirección de envío.');
    await api.guardarPerfil(nombre, direccion);
    await api.comprar(cupon.get());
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
