const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const pedidosController = require('../controllers/pedidosController');

const router = Router();
router.use(requireAuth);

// Alumno crea un pedido en una tanda
router.post('/', requireRol('ALUMNO'), pedidosController.crear);

// Pedidos del alumno logueado (con su código de entrega)
router.get('/mios', requireRol('ALUMNO'), pedidosController.listarDeUsuario);

// Tablero de cocina / atención: pedidos activos, SIN código de entrega
router.get('/', requireRol('COCINA', 'ATENCION', 'ADMIN'), pedidosController.listarActivos);

router.get('/:id', pedidosController.obtener);

// Cambio de estado: cocina (EN_PREPARACION, LISTO), atención (ENTREGADO + código, NO_RECOGIDO), alumno (CANCELADO)
router.patch('/:id/estado', pedidosController.cambiarEstado);

module.exports = router;
