// Cupón elegido y totales calculados por la BDD. Lo usan carrito y checkout.
import * as api from './api.js';
import { h, pesos, avisar } from './app.js';

export const cupon = {
  get: () => sessionStorage.getItem('cupon') ?? '',
  set: (c) => (c ? sessionStorage.setItem('cupon', c) : sessionStorage.removeItem('cupon')),
};
// Si el cupón guardado dejó de valer, lo saca, avisa y sigue sin descuento.
export async function totales() {
  if (cupon.get()) {
    try { return await api.total(cupon.get()); } catch (e) {
      cupon.set('');
      avisar(`Sacamos el cupón. ${e.message}`, 'error');
    }
  }
  return api.total();
}
export function lineas(t) {
  const fila = (a, b, c) => h('p', { class: c }, h('span', null, a), h('strong', null, b));
  return [
    fila('Subtotal', pesos(t.subtotal)),
    t.discount_percent > 0 && fila(`Cupón ${cupon.get()}`, `−${t.discount_percent}%`),
    fila('Total', pesos(t.total), 'total'),
  ].filter(Boolean);
}
