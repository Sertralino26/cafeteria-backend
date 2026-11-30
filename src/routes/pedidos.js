const { Router } = require('express');
const { AppError } = require('../errors');
const { requireAuth, requireRol } = require('../auth');
const pedidos = require('../services/pedidos');
const tandas = require('../services/tandas');
const sockets = require('../sockets');
const { fechaLocal } = require('../fechas');

const router = Router();
router.use(requireAuth);

const STAFF = ['COCINA', 'ATENCION', 'ADMIN'];

// Alumno crea un pedido en una tanda
router.post('/', requireRol('ALUMNO'), async (req, res) => {
  const pedido = await pedidos.crear(req.user.id, req.body);
  sockets.pedidoNuevo(pedido);
  sockets.tandaActualizada(await tandas.obtener(pedido.tanda_id));
  sockets.menuActualizado(fechaLocal(Date.parse(pedido.hora_entrega))); // el stock cambió
  res.status(201).json(pedido); // incluye codigo_entrega: solo lo ve el alumno dueño
});

// Pedidos del alumno logueado (con su código de entrega)
router.get('/mios', requireRol('ALUMNO'), async (req, res) => {
  res.json(await pedidos.listarDeUsuario(req.user.id));
});

// Tablero de cocina / atención: pedidos activos, SIN código de entrega
router.get('/', requireRol(...STAFF), async (_req, res) => {
  res.json(await pedidos.listarActivos());
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'id inválido');
  const esAlumno = req.user.rol === 'ALUMNO';
  const p = await pedidos.obtener(id, { incluirCodigo: esAlumno });
  if (!p) throw new AppError(404, 'El pedido no existe');
  if (esAlumno && p.usuario_id !== req.user.id) throw new AppError(403, 'Ese pedido no es tuyo');
  res.json(p);
});

// Cambio de estado: cocina (EN_PREPARACION, LISTO), atención (ENTREGADO + código, NO_RECOGIDO), alumno (CANCELADO)
router.patch('/:id/estado', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'id inválido');
  const { pedido, tandaId } = await pedidos.cambiarEstado(req.user, id, req.body?.estado, req.body?.codigo);
  sockets.pedidoActualizado(pedido);
  if (pedido.estado === 'CANCELADO') {
    sockets.tandaActualizada(await tandas.obtener(tandaId));
    sockets.menuActualizado(fechaLocal(Date.parse(pedido.hora_entrega))); // se devolvió stock
  }
  res.json(req.user.rol === 'ALUMNO' ? pedido : sockets.sinCodigo(pedido));
});

module.exports = router;
