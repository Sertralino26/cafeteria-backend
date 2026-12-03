const pedidosService = require('../services/pedidosService');
const tandasService = require('../services/tandasService');
const sockets = require('../sockets');
const { fechaLocal } = require('../fechas');
const { AppError } = require('../errors');

// Alumno crea un pedido en una tanda
async function crear(req, res) {
  const pedido = await pedidosService.crear(req.user.id, req.body);
  sockets.pedidoNuevo(pedido);
  sockets.tandaActualizada(await tandasService.obtener(pedido.tanda_id));
  sockets.menuActualizado(fechaLocal(Date.parse(pedido.hora_entrega))); // el stock cambió
  res.status(201).json(pedido); // incluye codigo_entrega: solo lo ve el alumno dueño
}

// Pedidos del alumno logueado (con su código de entrega)
async function listarDeUsuario(req, res) {
  res.json(await pedidosService.listarDeUsuario(req.user.id));
}

// Tablero de cocina / atención: pedidos activos, SIN código de entrega
async function listarActivos(req, res) {
  res.json(await pedidosService.listarActivos());
}

// Detalle del pedido (dueño o staff). El alumno solo ve los suyos y con su código.
async function obtener(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'id inválido');
  const esAlumno = req.user.rol === 'ALUMNO';
  const p = await pedidosService.obtener(id, { incluirCodigo: esAlumno });
  if (!p) throw new AppError(404, 'El pedido no existe');
  if (esAlumno && p.usuario_id !== req.user.id) throw new AppError(403, 'Ese pedido no es tuyo');
  res.json(p);
}

// Cambio de estado: cocina (EN_PREPARACION, LISTO), atención (ENTREGADO + código, NO_RECOGIDO), alumno (CANCELADO)
async function cambiarEstado(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'id inválido');
  const { pedido, tandaId } = await pedidosService.cambiarEstado(req.user, id, req.body?.estado, req.body?.codigo);
  sockets.pedidoActualizado(pedido);
  if (pedido.estado === 'CANCELADO') {
    sockets.tandaActualizada(await tandasService.obtener(tandaId));
    sockets.menuActualizado(fechaLocal(Date.parse(pedido.hora_entrega))); // se devolvió stock
  }
  res.json(req.user.rol === 'ALUMNO' ? pedido : sockets.sinCodigo(pedido));
}

module.exports = { crear, listarDeUsuario, listarActivos, obtener, cambiarEstado };
