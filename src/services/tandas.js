const db = require('../db');
const config = require('../config');
const { AppError } = require('../errors');

function formatear(t) {
  const cierraEn = Date.parse(t.hora_entrega) - t.cierre_minutos_antes * 60000;
  return {
    id: t.id,
    hora_entrega: t.hora_entrega,
    cupo_max: t.cupo_max,
    cupos_usados: t.cupos_usados,
    cupos_disponibles: t.cupo_max - t.cupos_usados,
    cierre_minutos_antes: t.cierre_minutos_antes,
    cierra_en: new Date(cierraEn).toISOString(),
    abierta: Date.now() < cierraEn && t.cupos_usados < t.cupo_max,
  };
}

async function obtener(id) {
  const t = await db.get('SELECT * FROM tandas WHERE id = $1', [id]);
  return t ? formatear(t) : undefined;
}

// Tandas de la última hora en adelante (cocina todavía necesita ver la que está en curso).
async function listar() {
  const desde = new Date(Date.now() - 60 * 60000).toISOString();
  const filas = await db.all('SELECT * FROM tandas WHERE hora_entrega >= $1 ORDER BY hora_entrega', [desde]);
  return filas.map(formatear);
}

async function crear({ hora_entrega, cupo_max, cierre_minutos_antes }) {
  const ms = Date.parse(hora_entrega);
  if (typeof hora_entrega !== 'string' || Number.isNaN(ms)) {
    throw new AppError(400, 'hora_entrega debe ser una fecha ISO 8601 válida');
  }
  if (ms <= Date.now()) throw new AppError(400, 'hora_entrega debe estar en el futuro');
  const cupo = cupo_max ?? 10;
  if (!Number.isInteger(cupo) || cupo < 1 || cupo > 200) throw new AppError(400, 'cupo_max debe ser un entero entre 1 y 200');
  const cierre = cierre_minutos_antes ?? config.cierreMinutos;
  if (!Number.isInteger(cierre) || cierre < 0 || cierre > 120) {
    throw new AppError(400, 'cierre_minutos_antes debe ser un entero entre 0 y 120');
  }
  const { id } = await db.run(
    'INSERT INTO tandas (hora_entrega, cupo_max, cierre_minutos_antes) VALUES ($1, $2, $3) RETURNING id',
    [new Date(ms).toISOString(), cupo, cierre]
  );
  return obtener(id);
}

module.exports = { formatear, obtener, listar, crear };
