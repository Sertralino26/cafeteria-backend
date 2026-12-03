const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const menuController = require('../controllers/menuController');
const { hoy } = require('../fechas');

const router = Router();
router.use(requireAuth);

// Menú de un día (por defecto, hoy). Es lo que ve el alumno al hacer su pedido.
router.get('/', menuController.delDia);

// Menú de la semana: 7 días desde ?desde=YYYY-MM-DD (por defecto, el lunes de esta semana).
router.get('/semana', menuController.semana);

// ADMIN: arma varios días de una vez. Body: { dias: [{ fecha, items: [{ producto_id, stock? }] }] }
// (va antes de '/:fecha' para que "semana" no se interprete como una fecha)
router.put('/semana', requireRol('ADMIN'), menuController.guardarVariosDias);

// ADMIN: reemplaza el menú de un día. Body: { items: [{ producto_id, stock? }] }  (items: [] vacía el día)
router.put('/:fecha', requireRol('ADMIN'), menuController.guardarUnDia);

module.exports = router;
