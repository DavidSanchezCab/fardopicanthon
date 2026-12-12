import * as api from './api.js';
import { $, avisar, parametro, exigirSesion, listado, tarjetaPedido } from './app.js';

await exigirSesion();
if (parametro('nuevo')) {
  avisar('Recibimos tu pedido. Queda pendiente hasta que confirmemos el pago.');
  history.replaceState(null, '', location.pathname);
}
listado($('#pedidos'), (n) => api.misPedidos(n), (o) => tarjetaPedido(o, false), 'Todavía no hiciste ningún pedido.')();
