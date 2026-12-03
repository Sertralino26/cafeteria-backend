const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const productosController = require('../controllers/productosController');

const router = Router();
router.use(requireAuth);

// Catálogo completo de productos (para que el admin elija al armar el menú del día).
// Lo que ve el alumno para pedir es GET /api/menu.
router.get('/', productosController.listar);
router.post('/', requireRol('ADMIN'), productosController.crear);
router.patch('/:id', requireRol('ADMIN'), productosController.actualizar);

module.exports = router;
