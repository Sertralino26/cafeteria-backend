const menuService = require('../services/menuService');
const { requireAuth, requireRol } = require('../auth');
const { hoy } = require('../fechas');
const sockets = require('../sockets');

// GET /api/menu?fecha= -> Menú del día (por defecto, hoy). Es lo que ve el alumno al hacer su pedido.
async function delDia(req, res) {
  const fecha = req.query.fecha ?? hoy();
  await menuService.exigirFecha(fecha);
  res.json(await menuService.delDia(fecha));
}

// GET /api/menu/semana?desde= -> Menú de 7 días desde el lunes de la semana actual.
async function semana(req, res) {
  res.json(await menuService.semana(req.query.desde));
}

// ADMIN: arma varios días de una vez. Body: { dias: [{ fecha, items: [{ producto_id, stock? }] }] }
async function guardarVariosDias(req, res) {
  const fechas = await menuService.guardarVariosDias(req.body?.dias);
  fechas.forEach((f) => sockets.menuActualizado(f));
  const dias = await Promise.all(fechas.map((f) => menuService.delDia(f)));
  res.json({ dias });
}

// ADMIN: reemplaza el menú de un día. Body: { items: [{ producto_id, stock? }] }
async function guardarUnDia(req, res) {
  await menuService.guardarUnDia(req.params.fecha, req.body?.items);
  sockets.menuActualizado(req.params.fecha);
  res.json(await menuService.delDia(req.params.fecha));
}

module.exports = { delDia, semana, guardarVariosDias, guardarUnDia };
