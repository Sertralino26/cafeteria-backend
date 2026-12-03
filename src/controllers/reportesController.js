const reportesService = require('../services/reportesService');
const { AppError } = require('../errors');

function aplanar(obj, prefijo = '', salida = {}) {
  for (const [clave, valor] of Object.entries(obj)) {
    const nombre = prefijo ? `${prefijo}.${clave}` : clave;
    if (valor && typeof valor === 'object' && !Array.isArray(valor)) aplanar(valor, nombre, salida);
    else salida[nombre] = valor;
  }
  return salida;
}

const escapar = (v) => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function aCsv(filas, columnas) {
  const cols = columnas ?? (filas[0] ? Object.keys(filas[0]) : []);
  if (!cols.length) return '';
  const lineas = [cols.join(',')];
  for (const fila of filas) lineas.push(cols.map((c) => escapar(fila[c])).join(','));
  return lineas.join('\n');
}

function responder(req, res, datos, { recurso, coleccion, columnas } = {}) {
  const formato = req.query.formato ?? 'json';
  if (formato === 'json') return res.json(datos);
  if (formato !== 'csv') throw new AppError(400, 'formato debe ser json o csv');

  const filas = coleccion ? datos[coleccion] : [aplanar(datos)];
  const csv = `\uFEFF${aCsv(filas, columnas)}`;
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="reporte-${recurso}-${datos.desde}_${datos.hasta}.csv"`);
  res.send(csv);
}

// Índice de reportes disponibles.
async function indice(_req, res) {
  res.json({
    reportes: [
      { ruta: '/api/reportes/resumen', descripcion: 'KPIs de pedidos, ingresos, ticket promedio y unidades' },
      { ruta: '/api/reportes/ventas', descripcion: 'Serie de ventas por dia/semana/mes (?agrupar=)' },
      { ruta: '/api/reportes/productos', descripcion: 'Ranking de productos por unidades e ingresos' },
      { ruta: '/api/reportes/categorias', descripcion: 'Totales por categoria' },
      { ruta: '/api/reportes/menu', descripcion: 'Menu y stock por fecha: vendido, restante y agotado' },
    ],
    filtros: 'desde=YYYY-MM-DD, hasta=YYYY-MM-DD (por defecto, ultimos 7 dias)',
    formatos: 'json (por defecto) o csv con ?formato=csv',
  });
}

async function resumen(req, res) {
  responder(req, res, await reportesService.resumen(req.query), { recurso: 'resumen' });
}

async function ventas(req, res) {
  responder(req, res, await reportesService.ventas(req.query), {
    recurso: 'ventas',
    coleccion: 'serie',
    columnas: ['periodo', 'pedidos', 'ingresos', 'ticket_promedio'],
  });
}

async function productos(req, res) {
  responder(req, res, await reportesService.productos(req.query), {
    recurso: 'productos',
    coleccion: 'items',
    columnas: ['producto_id', 'nombre', 'categoria', 'unidades', 'ingresos'],
  });
}

async function categorias(req, res) {
  responder(req, res, await reportesService.categorias(req.query), {
    recurso: 'categorias',
    coleccion: 'items',
    columnas: ['categoria', 'unidades', 'ingresos', 'pedidos'],
  });
}

async function menu(req, res) {
  responder(req, res, await reportesService.menu(req.query), {
    recurso: 'menu',
    coleccion: 'items',
    columnas: ['fecha', 'producto_id', 'nombre', 'categoria', 'stock_restante', 'sin_limite', 'agotado', 'vendido', 'pedidos'],
  });
}

module.exports = { indice, resumen, ventas, productos, categorias, menu };
