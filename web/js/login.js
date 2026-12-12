import * as api from './api.js';
import { $, accion, avisar, volverA } from './app.js';

function modo(registro) {
  $('#ingresar').hidden = registro;
  $('#registrar').hidden = !registro;
  avisar('');
}
$('#ir-registro').addEventListener('click', () => modo(true));
$('#ir-ingreso').addEventListener('click', () => modo(false));

$('#ingresar').addEventListener('submit', (e) => {
  e.preventDefault();
  accion($('#ingresar button'), async () => {
    await api.ingresar($('#email').value.trim(), $('#password').value);
    location.replace(volverA());
  });
});
$('#registrar').addEventListener('submit', (e) => {
  e.preventDefault();
  accion($('#registrar button'), async () => {
    const nombre = $('#nombre').value.trim();
    if (nombre.length < 2) throw new api.ErrorVisible('Escribí un nombre de al menos 2 letras.');
    if (await api.registrar($('#email2').value.trim(), $('#password2').value, nombre)) {
      location.replace(volverA());
      return;
    }
    $('#registrar').reset();
    modo(false);
    // Mismo mensaje exista o no la cuenta: no revela qué emails están registrados.
    avisar('Te enviamos un email para confirmar la cuenta. Después, ingresá acá.');
  });
});

// Si ya hay sesión (o volvió del email de confirmación), no hace falta el formulario.
if (await api.sesion()) location.replace(volverA());
