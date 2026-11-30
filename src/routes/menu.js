const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const menu = require('../services/menu');
const { hoy } = require('../fechas');
const sockets = require('../sockets');

const router = Router();
router.use(requireAuth);

// Menú de un día (por defecto, hoy). Es lo que ve el alumno al hacer su pedido.
router.get('/', async (req, res) => {
  const fecha = req.query.fecha ?? hoy();
  menu.exigirFecha(fecha);
  res.json(await menu.delDia(fecha));
});

// Menú de la semana: 7 días desde ?desde=YYYY-MM-DD (por defecto, el lunes de esta semana).
router.get('/semana', async (req, res) => res.json(await menu.semana(req.query.desde)));

// ADMIN: arma varios días de una vez. Body: { dias: [{ fecha, items: [{ producto_id, stock? }] }] }
// (va antes de '/:fecha' para que "semana" no se interprete como una fecha)
router.put('/semana', requireRol('ADMIN'), async (req, res) => {
  const fechas = await menu.guardarVariosDias(req.body?.dias);
  fechas.forEach((f) => sockets.menuActualizado(f));
  const dias = await Promise.all(fechas.map((f) => menu.delDia(f)));
  res.json({ dias });
});

// ADMIN: reemplaza el menú de un día. Body: { items: [{ producto_id, stock? }] }  (items: [] vacía el día)
router.put('/:fecha', requireRol('ADMIN'), async (req, res) => {
  await menu.guardarUnDia(req.params.fecha, req.body?.items);
  sockets.menuActualizado(req.params.fecha);
  res.json(await menu.delDia(req.params.fecha));
});

module.exports = router;
