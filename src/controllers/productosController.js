const productosService = require('../services/productosService');
const { requireAuth, requireRol } = require('../auth');

// GET /api/productos -> Catálogo (ADMIN ve todos, incluso no disponibles; ALUMNO solo disponibles).
async function listar(req, res) {
  const productos = await productosService.listar(req.user.rol);
  res.json(productos);
}

// POST /api/productos -> Crear producto (solo ADMIN).
async function crear(req, res) {
  const producto = await productosService.crear(req.body);
  res.status(201).json(producto);
}

// PATCH /api/productos/:id -> Actualizar producto (solo ADMIN).
async function actualizar(req, res) {
  const producto = await productosService.actualizar(req.params.id, req.body);
  res.json(producto);
}

module.exports = { listar, crear, actualizar };
