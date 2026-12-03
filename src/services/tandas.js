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

// Tandas de la última hora en adelante (cocina todavía necesita ver la que está en curso),
// o del día calendario local indicado (YYYY-MM-DD) cuando se envía.
async function listar(fecha) {
  let filas;
  if (fecha) {
    if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      throw new AppError(400, 'fecha debe ser una fecha válida en formato YYYY-MM-DD');
    }
    const inicioLocal = Date.parse(`${fecha}T00:00:00`);
    const finLocal = Date.parse(`${fecha}T23:59:59.999`);
    const desde = new Date(inicioLocal - config.utcOffsetMinutes * 60000).toISOString();
    const hasta = new Date(finLocal - config.utcOffsetMinutes * 60000).toISOString();
    filas = await db.all('SELECT * FROM tandas WHERE hora_entrega >= $1 AND hora_entrega < $2 ORDER BY hora_entrega', [desde, hasta]);
  } else {
    const desde = new Date(Date.now() - 60 * 60000).toISOString();
    filas = await db.all('SELECT * FROM tandas WHERE hora_entrega >= $1 ORDER BY hora_entrega', [desde]);
  }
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

// Elimina una tanda solo si no tiene pedidos asociados.
async function eliminar(id) {
  const t = await db.get('SELECT * FROM tandas WHERE id = $1', [id]);
  if (!t) throw new AppError(404, 'La tanda no existe');

  const pedidos = await db.all('SELECT id FROM pedidos WHERE tanda_id = $1', [id]);
  if (pedidos.length > 0) throw new AppError(409, 'No se puede eliminar una tanda que tiene pedidos');

  await db.run('DELETE FROM tandas WHERE id = $1', [id]);
  return t;
}

module.exports = { formatear, obtener, listar, crear, eliminar };
