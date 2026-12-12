import * as api from './api.js';
import { $, accion, avisar, volverA } from './app.js';

function modo(registro) {
  $('#ingresar').hidden = registro;
  $('#registrar').hidden = !registro;
  avisar('');
}
$('#ir-registro').addEventListener('click', () => modo(true));
$('#ir-ingreso').addEventListener('click', () => modo(false));

// Limite de login "humano": hasta 5 intentos fallidos por minuto; despues se bloquea el
// formulario 60 s. Solo frena a una persona o a un script ingenuo en este navegador:
// la defensa real contra fuerza bruta son las contraseñas largas y el limite de Auth.
const MAX_FALLOS = 5, VENTANA_MS = 60_000, CLAVE = 'login_fallos';
function fallos() {
  try {
    const ahora = Date.now();
    return JSON.parse(localStorage.getItem(CLAVE) || '[]').filter((t) => ahora - t < VENTANA_MS);
  } catch { return []; }
}
function segundosBloqueo() {
  const f = fallos();
  return f.length >= MAX_FALLOS ? Math.ceil((VENTANA_MS - (Date.now() - f[0])) / 1000) : 0;
}

$('#ingresar').addEventListener('submit', (e) => {
  e.preventDefault();
  const espera = segundosBloqueo();
  if (espera > 0) {
    avisar(`Demasiados intentos. Probá de nuevo en ${espera} segundos.`, 'error');
    return;
  }
  accion($('#ingresar button'), async () => {
    try {
      await api.ingresar($('#email').value.trim(), $('#password').value);
    } catch (err) {
      try { localStorage.setItem(CLAVE, JSON.stringify([...fallos(), Date.now()])); } catch { /* sin storage */ }
      throw err;
    }
    try { localStorage.removeItem(CLAVE); } catch { /* sin storage */ }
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
