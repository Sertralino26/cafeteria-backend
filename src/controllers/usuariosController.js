const usuariosService = require('../services/usuariosService');
const { requireAuth, requireRol } = require('../auth');

// GET /api/usuarios -> Listar usuarios (admin).
async function listar(req, res) {
  const usuarios = await usuariosService.listar();
  res.json(usuarios);
}

// PUT /api/usuarios/:id -> Actualizar usuario (admin).
async function actualizar(req, res) {
  const { usuario } = await usuariosService.actualizar(req.params.id, req.body);
  res.json({ usuario });
}

module.exports = { listar, actualizar };
