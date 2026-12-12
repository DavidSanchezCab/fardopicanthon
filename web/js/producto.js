import * as api from './api.js';
import { $, h, pesos, fecha, foto, uuidDeLaUrl, accion, avisar, avisarError, urlLogin, listado, tarjeta, contarCarrito } from './app.js';

const id = uuidDeLaUrl('id');
const cont = $('#producto');

function dibujar(p, s) {
  document.title = `${p.name} · Mateando`;
  const tope = Math.min(p.stock, api.MAX_POR_ITEM);
  const cant = h('input', { id: 'cantidad', type: 'number', min: 1, max: tope, step: 1, value: 1, required: true });
  const boton = h('button', null, 'Agregar al carrito');
  const form = h('form', { class: 'agregar', onsubmit: (e) => {
    e.preventDefault();
    if (!s) { location.assign(urlLogin()); return; }
    accion(boton, async () => {
      const suma = await api.cantidadEnCarrito(id) + cant.valueAsNumber;
      if (suma > tope) {
        throw new api.ErrorVisible(`Podés llevar hasta ${tope}, contando lo que ya está en tu carrito.`);
      }
      await api.fijarCantidad(id, suma);
      avisar('Listo, está en tu carrito.');
      contarCarrito();
    });
  } }, h('label', { for: 'cantidad' }, 'Cantidad'), cant, boton);

  cont.replaceChildren(foto(p), h('div', null,
    h('h1', null, p.name),
    h('p', { class: 'precio' }, pesos(p.price)),
    h('p', { class: 'stock' }, p.stock > 0 ? `${p.stock} en stock` : 'Sin stock'),
    p.stock > 0 && form));
}

function formResena(s, recargar) {
  if (!s) return h('p', null, h('a', { href: urlLogin() }, 'Ingresá'), ' para dejar una reseña.');
  const texto = h('textarea', { id: 'resena', maxlength: 1000, rows: 4, required: true });
  const boton = h('button', null, 'Publicar reseña');
  return h('form', { class: 'campos', onsubmit: (e) => {
    e.preventDefault();
    accion(boton, async () => {
      if (!texto.value.trim()) throw new api.ErrorVisible('Escribí algo antes de publicar.');
      await api.agregarResena(id, texto.value.trim());
      texto.value = '';
      avisar('Gracias, tu reseña ya está publicada.');
      await recargar();
    });
  } }, h('label', { for: 'resena' }, 'Tu reseña'), texto, boton);
}

const resena = (r) => h('article', null,
  h('p', null, h('strong', null, r.display_name ?? 'Cliente'), h('span', { class: 'suave' }, ` · ${fecha(r.created_at)}`)),
  h('p', { class: 'texto' }, r.body));

try {
  const p = id && await api.producto(id);
  if (!p) {
    cont.replaceChildren(h('p', { class: 'vacio' }, 'No encontramos ese producto. ', h('a', { href: 'index.html' }, 'Ver todos')));
  } else {
    const s = await api.sesion();
    dibujar(p, s);
    const recargar = listado($('#resenas'), (n) => api.resenas(id, n), resena, 'Todavía no hay reseñas de este producto.');
    $('#nueva').append(formResena(s, recargar));
    $('#opiniones').hidden = false;
    await recargar();
    const otros = (await api.productos({ tam: 20 })).filas.filter((o) => o.id !== id && o.stock > 0);
    // Primero los de otro tipo: si mira un mate, le sirve más una bombilla que otro mate.
    const clase = (o) => o.name.split(' ')[0];
    const vistos = new Set([clase(p)]);
    const distintos = otros.filter((o) => !vistos.has(clase(o)) && vistos.add(clase(o)));
    const elegidos = [...distintos, ...otros.filter((o) => !distintos.includes(o))].slice(0, 4);
    $('#otros').replaceChildren(...elegidos.map((o) => tarjeta(o)));
    $('#relacionados').hidden = !elegidos.length;
  }
} catch (e) {
  cont.replaceChildren();
  avisarError(e);
}
