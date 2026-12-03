const tandasService = require('../services/tandasService');
const sockets = require('../sockets');
const { AppError } = require('../errors');

// GET /api/tandas -> Tandas (por defecto, las próximas; o por fecha YYYY-MM-DD).
async function listar(req, res) {
  res.json(await tandasService.listar(req.query.fecha));
}

// POST /api/tandas (ADMIN) -> crea una tanda.
async function crear(req, res) {
  const t = await tandasService.crear(req.body || {});
  sockets.tandaActualizada(t);
  res.status(201).json(t);
}

// DELETE /api/tandas/:id (ADMIN) -> elimina una tanda (solo si no tiene pedidos).
async function eliminar(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'id inválido');
  const t = await tandasService.eliminar(id);
  res.status(200).json({ mensaje: 'Tanda eliminada correctamente', tanda: t });
}

module.exports = { listar, crear, eliminar };
