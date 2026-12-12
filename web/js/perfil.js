import * as api from './api.js';
import { $, accion, avisar, avisarError, exigirSesion } from './app.js';

$('#datos').addEventListener('submit', (e) => {
  e.preventDefault();
  accion($('#datos button'), async () => {
    const nombre = $('#nombre').value.trim();
    const direccion = $('#direccion').value.trim();
    if (!nombre || !direccion) throw new api.ErrorVisible('Completá el nombre y la dirección.');
    await api.guardarPerfil(nombre, direccion);
    avisar('Perfil guardado. Vamos a usar esta dirección en tus próximos pedidos.');
  });
});

const s = await exigirSesion();
$('#email').textContent = s.user.email;
try {
  const p = await api.perfil();
  $('#nombre').value = p?.display_name ?? '';
  $('#direccion').value = p?.address ?? '';
  $('#datos').hidden = false;
} catch (e) { avisarError(e); }
