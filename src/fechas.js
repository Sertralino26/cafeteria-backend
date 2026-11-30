// Las fechas del menú son "días calendario locales" (Lima, UTC-5 por defecto) en formato YYYY-MM-DD.
// Las horas de las tandas se guardan en UTC; aquí se convierten al día local.
const config = require('./config');

const RE = /^\d{4}-\d{2}-\d{2}$/;

const fechaLocal = (ms) => new Date(ms + config.utcOffsetMinutes * 60000).toISOString().slice(0, 10);
const hoy = () => fechaLocal(Date.now());

function esFechaValida(s) {
  if (typeof s !== 'string' || !RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function sumarDias(s, n) {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Lunes de la semana que contiene la fecha dada.
function lunesDe(s) {
  const dia = new Date(`${s}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return sumarDias(s, -((dia + 6) % 7));
}

module.exports = { fechaLocal, hoy, esFechaValida, sumarDias, lunesDe };
