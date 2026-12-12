import * as api from './api.js';
import { $, h, pesos, foto, accion, avisar, exigirSesion, listado, tarjetaPedido } from './app.js';

await exigirSesion();
// Esto solo decide qué se ve. Quien se lo saltee choca con RLS y las funciones de la BDD.
const admin = await api.esAdmin().catch(() => false);
$(admin ? '#panel' : '#sin-acceso').hidden = false;
if (admin) iniciar();

function iniciar() {
  const dialogo = $('#editar');
  const form = $('#form-producto');
  const error = $('#error-producto'); // va adentro del diálogo: el aviso general queda tapado
  let actual = null;

  const cargarProductos = listado($('#productos'), (n) => api.productos({ n, tam: 20 }), (p) => {
    const borrar = h('button', { type: 'button', class: 'sec', 'aria-label': `Borrar ${p.name}`, onclick: () => {
      if (!window.confirm(`¿Borrar "${p.name}"?`)) return;
      accion(borrar, async () => {
        await api.borrarProducto(p);
        avisar('Producto borrado.');
        await cargarProductos();
      });
    } }, 'Borrar');
    return h('article', { class: 'item' }, foto(p, { loading: 'lazy' }),
      h('div', null, h('h2', null, p.name), h('p', null, `${pesos(p.price)} · ${p.stock} en stock`)),
      h('button', { type: 'button', 'aria-label': `Editar ${p.name}`, onclick: () => abrir(p) }, 'Editar'), borrar);
  }, 'No hay productos cargados.');

  const cargarPedidos = listado($('#pedidos'), (n) => api.todosLosPedidos(n), (o) => {
    const boton = (texto, pagado, estado) => {
      const b = h('button', { type: 'button', class: pagado ? null : 'sec', disabled: o.status === estado,
        onclick: () => accion(b, async () => {
          await api.marcarPedido(o.id, pagado);
          avisar('Estado del pedido actualizado.');
          await cargarPedidos();
        }) }, texto);
      return b;
    };
    return tarjetaPedido(o, true, h('div', { class: 'botones' },
      boton('Marcar pagada', true, 'pagada'), boton('Marcar no pagada', false, 'no_pagada')));
  }, 'Todavía no hay pedidos.');

  function abrir(p) {
    actual = p;
    form.reset();
    error.textContent = '';
    $('#titulo-producto').textContent = p ? 'Editar producto' : 'Nuevo producto';
    $('#p-nombre').value = p?.name ?? '';
    $('#p-precio').value = p?.price ?? '';
    $('#p-stock').value = p?.stock ?? '';
    $('#p-imagen').required = !p;
    $('#ayuda-imagen').textContent = `JPG, PNG o WebP, hasta 2 MB.${p ? ' Dejalo vacío para conservar la actual.' : ''}`;
    dialogo.showModal();
  }
  $('#nuevo').addEventListener('click', () => abrir(null));
  $('#cancelar').addEventListener('click', () => dialogo.close());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const boton = $('#guardar');
    if (boton.disabled) return;
    const datos = {
      name: $('#p-nombre').value.trim(),
      price: $('#p-precio').valueAsNumber,
      stock: $('#p-stock').valueAsNumber,
    };
    error.textContent = datos.name ? '' : 'Falta el nombre.';
    if (!datos.name) return;
    boton.disabled = true;
    try {
      await api.guardarProducto(actual, datos, $('#p-imagen').files[0]);
      dialogo.close();
      avisar('Producto guardado.');
      await cargarProductos();
    } catch (err) {
      error.textContent = err instanceof api.ErrorVisible ? err.message : 'No se pudo guardar.';
    } finally { boton.disabled = false; }
  });

  function ver(pedidos) {
    $('#vista-productos').hidden = pedidos;
    $('#vista-pedidos').hidden = !pedidos;
    $('#nuevo').hidden = pedidos;
    $('#ver-productos').setAttribute('aria-pressed', !pedidos);
    $('#ver-pedidos').setAttribute('aria-pressed', pedidos);
    avisar('');
    (pedidos ? cargarPedidos : cargarProductos)();
  }
  $('#ver-productos').addEventListener('click', () => ver(false));
  $('#ver-pedidos').addEventListener('click', () => ver(true));
  ver(false);
}
