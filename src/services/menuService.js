const db = require('../db');
const { AppError } = require('../errors');
const { hoy, esFechaValida, sumarDias, lunesDe } = require('../fechas');

const MAX_DIAS_ADELANTE = 60;

function exigirFecha(fecha, nombre = 'fecha') {
  if (!esFechaValida(fecha)) throw new AppError(400, `${nombre} debe tener formato YYYY-MM-DD`);
}

function mapear(r) {
  return {
    producto_id: r.producto_id,
    nombre: r.nombre,
    descripcion: r.descripcion,
    categoria: r.categoria,
    imagen_url: r.imagen_url,
    precio: r.precio,
    stock: r.stock, // null = sin límite
    agotado: r.stock !== null && r.stock <= 0,
  };
}

async function delDia(fecha) {
  const filas = await db.all(
    `SELECT m.producto_id, p.nombre, p.descripcion, p.categoria, p.imagen_url, p.precio, m.stock
     FROM menu_dia m JOIN productos p ON p.id = m.producto_id
     WHERE m.fecha = $1 AND p.disponible = true
     ORDER BY p.categoria, p.id`,
    [fecha]
  );
  return { fecha, items: filas.map(mapear) };
}

// 7 días consecutivos empezando en `desde` (por defecto, el lunes de la semana actual).
async function semana(desde) {
  const inicio = desde ?? lunesDe(hoy());
  exigirFecha(inicio, 'desde');
  const dias = await Promise.all(Array.from({ length: 7 }, (_, i) => delDia(sumarDias(inicio, i))));
  return { desde: inicio, hasta: sumarDias(inicio, 6), dias };
}

// Reemplaza TODO el menú de un día. Debe llamarse dentro de una transacción.
async function guardarDia(fecha, items, tx = db) {
  exigirFecha(fecha);
  if (fecha < hoy()) throw new AppError(400, `No puedes editar el menú de un día pasado (${fecha})`);
  if (fecha > sumarDias(hoy(), MAX_DIAS_ADELANTE)) {
    throw new AppError(400, `Solo puedes armar el menú hasta ${MAX_DIAS_ADELANTE} días adelante`);
  }
  if (!Array.isArray(items) || items.length > 50) throw new AppError(400, 'items debe ser una lista de hasta 50 productos');

  const vistos = new Set();
  const filas = [];
  for (const it of items) {
    if (!Number.isInteger(it?.producto_id)) throw new AppError(400, 'Cada item necesita producto_id entero');
    if (vistos.has(it.producto_id)) throw new AppError(400, `Producto ${it.producto_id} repetido en ${fecha}`);
    vistos.add(it.producto_id);
    const existe = await tx.get('SELECT 1 FROM productos WHERE id = $1', [it.producto_id]);
    if (!existe) throw new AppError(400, `El producto ${it.producto_id} no existe`);
    const stock = it.stock ?? null; // omitido o null = sin límite
    if (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > 1000)) {
      throw new AppError(400, 'stock debe ser null o un entero entre 0 y 1000');
    }
    filas.push({ producto_id: it.producto_id, stock });
  }

  await tx.run('DELETE FROM menu_dia WHERE fecha = $1', [fecha]);
  for (const f of filas) {
    await tx.run('INSERT INTO menu_dia (fecha, producto_id, stock) VALUES ($1, $2, $3)', [fecha, f.producto_id, f.stock]);
  }
}

const guardarUnDia = (fecha, items) => db.tx((tx) => guardarDia(fecha, items, tx));

const guardarVariosDias = (dias) =>
  db.tx(async (tx) => {
    if (!Array.isArray(dias) || dias.length < 1 || dias.length > 14) {
      throw new AppError(400, 'dias debe ser una lista de 1 a 14 días');
    }
    const fechas = dias.map((d) => d?.fecha);
    if (new Set(fechas).size !== fechas.length) throw new AppError(400, 'Hay fechas repetidas en dias');
    for (const d of dias) await guardarDia(d?.fecha, d?.items, tx); // si uno falla, no se guarda ninguno
    return fechas;
  });

module.exports = { exigirFecha, delDia, semana, guardarUnDia, guardarVariosDias };
