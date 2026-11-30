const db = require('../db');
const config = require('../config');
const { AppError } = require('../errors');
const { hoy, esFechaValida, sumarDias } = require('../fechas');

const MAX_DIAS = 366;
const GRANULARIDAD = { dia: 'day', semana: 'week', mes: 'month' };

// Normaliza y valida el rango de fechas locales (YYYY-MM-DD, Lima por defecto).
// Devuelve también las fronteras en UTC para filtrar por t.hora_entrega.
function rango({ desde, hasta } = {}) {
  const h = hoy();
  const d = desde ?? sumarDias(h, -6);
  const hs = hasta ?? h;
  if (!esFechaValida(d)) throw new AppError(400, 'desde debe tener formato YYYY-MM-DD');
  if (!esFechaValida(hs)) throw new AppError(400, 'hasta debe tener formato YYYY-MM-DD');
  if (d > hs) throw new AppError(400, 'desde no puede ser mayor que hasta');
  if (hs > sumarDias(d, MAX_DIAS)) throw new AppError(400, `El rango máximo es de ${MAX_DIAS} días`);
  const offset = config.utcOffsetMinutes;
  const inicio = new Date(Date.parse(`${d}T00:00:00Z`) - offset * 60000).toISOString();
  const fin = new Date(Date.parse(`${hs}T00:00:00Z`) + 86400000 - offset * 60000).toISOString();
  return { desde: d, hasta: hs, inicio, fin, offset };
}

const redondear = (n) => Math.round(n * 100) / 100;

// KPIs del periodo. Los ingresos cuentan solo pedidos ENTREGADO.
async function resumen(query) {
  const r = rango(query);
  const pedidos = await db.get(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE p.estado = 'ENTREGADO')::int AS entregados,
            COUNT(*) FILTER (WHERE p.estado = 'CANCELADO')::int AS cancelados,
            COUNT(*) FILTER (WHERE p.estado = 'NO_RECOGIDO')::int AS no_recogidos,
            COUNT(*) FILTER (WHERE p.estado = 'PENDIENTE')::int AS pendientes,
            COUNT(*) FILTER (WHERE p.estado = 'EN_PREPARACION')::int AS en_preparacion,
            COUNT(*) FILTER (WHERE p.estado = 'LISTO')::int AS listos,
            COALESCE(SUM(p.total) FILTER (WHERE p.estado = 'ENTREGADO'), 0) AS ingresos
     FROM pedidos p JOIN tandas t ON t.id = p.tanda_id
     WHERE t.hora_entrega >= $1 AND t.hora_entrega < $2`,
    [r.inicio, r.fin]
  );
  const { unidades } = await db.get(
    `SELECT COALESCE(SUM(d.cantidad), 0)::int AS unidades
     FROM detalle_pedido d
     JOIN pedidos p ON p.id = d.pedido_id
     JOIN tandas t ON t.id = p.tanda_id
     WHERE p.estado = 'ENTREGADO' AND t.hora_entrega >= $1 AND t.hora_entrega < $2`,
    [r.inicio, r.fin]
  );
  return {
    desde: r.desde,
    hasta: r.hasta,
    pedidos: {
      total: pedidos.total,
      entregados: pedidos.entregados,
      cancelados: pedidos.cancelados,
      no_recogidos: pedidos.no_recogidos,
      pendientes: pedidos.pendientes,
      en_preparacion: pedidos.en_preparacion,
      listos: pedidos.listos,
    },
    ventas: {
      ingresos: redondear(pedidos.ingresos),
      ticket_promedio: pedidos.entregados ? redondear(pedidos.ingresos / pedidos.entregados) : 0,
      unidades,
    },
  };
}

// Serie temporal de ventas agrupada por día, semana o mes.
async function ventas(query) {
  const r = rango(query);
  const agrupar = query?.agrupar ?? 'dia';
  const unidad = GRANULARIDAD[agrupar];
  if (!unidad) throw new AppError(400, 'agrupar debe ser dia, semana o mes');

  const filas = await db.all(
    `SELECT to_char(date_trunc($1::text, (t.hora_entrega + make_interval(mins => $2::int))), 'YYYY-MM-DD') AS periodo,
            COUNT(*)::int AS pedidos,
            COALESCE(SUM(p.total), 0) AS ingresos
     FROM pedidos p JOIN tandas t ON t.id = p.tanda_id
     WHERE p.estado = 'ENTREGADO' AND t.hora_entrega >= $3 AND t.hora_entrega < $4
     GROUP BY 1 ORDER BY 1`,
    [unidad, r.offset, r.inicio, r.fin]
  );

  const conTicket = filas.map((f) => ({
    periodo: f.periodo,
    pedidos: f.pedidos,
    ingresos: redondear(f.ingresos),
    ticket_promedio: f.pedidos ? redondear(f.ingresos / f.pedidos) : 0,
  }));

  let serie = conTicket;
  if (agrupar === 'dia') {
    const porDia = new Map(conTicket.map((f) => [f.periodo, f]));
    serie = [];
    for (let f = r.desde; f <= r.hasta; f = sumarDias(f, 1)) {
      serie.push(porDia.get(f) ?? { periodo: f, pedidos: 0, ingresos: 0, ticket_promedio: 0 });
    }
  }
  return { desde: r.desde, hasta: r.hasta, agrupar, serie };
}

// Ranking de productos vendidos (solo pedidos entregados).
async function productos(query) {
  const r = rango(query);
  const items = await db.all(
    `SELECT pr.id AS producto_id, pr.nombre,
            COALESCE(pr.categoria, 'Sin categoría') AS categoria,
            SUM(d.cantidad)::int AS unidades,
            SUM(d.cantidad * d.precio_unitario) AS ingresos
     FROM detalle_pedido d
     JOIN pedidos p ON p.id = d.pedido_id
     JOIN tandas t ON t.id = p.tanda_id
     JOIN productos pr ON pr.id = d.producto_id
     WHERE p.estado = 'ENTREGADO' AND t.hora_entrega >= $1 AND t.hora_entrega < $2
     GROUP BY pr.id, pr.nombre, pr.categoria
     ORDER BY ingresos DESC, unidades DESC`,
    [r.inicio, r.fin]
  );
  return {
    desde: r.desde,
    hasta: r.hasta,
    items: items.map((i) => ({ ...i, ingresos: redondear(i.ingresos) })),
  };
}

// Totales por categoría.
async function categorias(query) {
  const r = rango(query);
  const items = await db.all(
    `SELECT COALESCE(pr.categoria, 'Sin categoría') AS categoria,
            SUM(d.cantidad)::int AS unidades,
            SUM(d.cantidad * d.precio_unitario) AS ingresos,
            COUNT(DISTINCT p.id)::int AS pedidos
     FROM detalle_pedido d
     JOIN pedidos p ON p.id = d.pedido_id
     JOIN tandas t ON t.id = p.tanda_id
     JOIN productos pr ON pr.id = d.producto_id
     WHERE p.estado = 'ENTREGADO' AND t.hora_entrega >= $1 AND t.hora_entrega < $2
     GROUP BY 1
     ORDER BY ingresos DESC`,
    [r.inicio, r.fin]
  );
  return {
    desde: r.desde,
    hasta: r.hasta,
    items: items.map((i) => ({ ...i, ingresos: redondear(i.ingresos) })),
  };
}

// Menú/stock por fecha y producto: stock restante, unidades vendidas y pedidos.
// "vendido" incluye todos los pedidos NO cancelados (cancelar devuelve stock).
async function menu(query) {
  const r = rango(query);
  const filas = await db.all(
    `WITH ventas AS (
       SELECT to_char((t.hora_entrega + make_interval(mins => $1::int)), 'YYYY-MM-DD') AS fecha,
              d.producto_id,
              SUM(d.cantidad)::int AS vendido,
              COUNT(DISTINCT p.id)::int AS pedidos
       FROM detalle_pedido d
       JOIN pedidos p ON p.id = d.pedido_id
       JOIN tandas t ON t.id = p.tanda_id
       WHERE p.estado <> 'CANCELADO' AND t.hora_entrega >= $2 AND t.hora_entrega < $3
       GROUP BY 1, d.producto_id
     )
     SELECT m.fecha::text AS fecha, m.producto_id, pr.nombre,
            COALESCE(pr.categoria, 'Sin categoría') AS categoria,
            m.stock, COALESCE(v.vendido, 0) AS vendido, COALESCE(v.pedidos, 0) AS pedidos
     FROM menu_dia m
     JOIN productos pr ON pr.id = m.producto_id
     LEFT JOIN ventas v ON v.fecha = m.fecha::text AND v.producto_id = m.producto_id
     WHERE m.fecha >= $4::date AND m.fecha <= $5::date
     ORDER BY m.fecha, pr.categoria, pr.id`,
    [r.offset, r.inicio, r.fin, r.desde, r.hasta]
  );
  return {
    desde: r.desde,
    hasta: r.hasta,
    items: filas.map((f) => ({
      fecha: f.fecha,
      producto_id: f.producto_id,
      nombre: f.nombre,
      categoria: f.categoria,
      stock_restante: f.stock, // null = sin límite
      sin_limite: f.stock === null,
      agotado: f.stock !== null && f.stock <= 0,
      vendido: f.vendido,
      pedidos: f.pedidos,
    })),
  };
}

module.exports = { rango, resumen, ventas, productos, categorias, menu };
