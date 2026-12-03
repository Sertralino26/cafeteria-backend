const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const reportesController = require('../controllers/reportesController');

const router = Router();

router.use(requireAuth, requireRol('ADMIN'));

// Índice de reportes disponibles.
router.get('/', reportesController.indice);

router.get('/resumen', reportesController.resumen);
router.get('/ventas', reportesController.ventas);
router.get('/productos', reportesController.productos);
router.get('/categorias', reportesController.categorias);
router.get('/menu', reportesController.menu);

module.exports = router;
