const { Router } = require('express');
const db = require('../db');
const bcrypt = require('bcryptjs');
const { AppError } = require('../errors');
const { requireAuth, requireRol } = require('../auth');

const router = Router();

router.use(requireAuth);

// GET /api/usuarios -> Listar usuarios (admin)
router.get('/', requireRol('ADMIN'), async (_req, res) => {
  const usuarios = await db.all('SELECT id, nombre, email, rol FROM usuarios ORDER BY id');
  res.json(usuarios);
});

// PUT /api/usuarios/:id -> Actualizar usuario (admin)
router.put('/:id', requireRol('ADMIN'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'id inválido');
  const { nombre, email, password, rol } = req.body;
  const u = await db.get('SELECT * FROM usuarios WHERE id = $1', [id]);
  if (!u) throw new AppError(404, 'Usuario no encontrado');

  const updates = {};
  if (nombre !== undefined) updates.nombre = String(nombre);
  if (email !== undefined) updates.email = String(email).trim().toLowerCase();
  if (password) updates.password_hash = bcrypt.hashSync(String(password), 10);
  if (rol !== undefined) updates.rol = String(rol);

  if (Object.keys(updates).length) {
    const setClause = Object.keys(updates).map((k, i) => `${k} = $${i + 1}`).join(', ');
    await db.run(`UPDATE usuarios SET ${setClause} WHERE id = $${Object.keys(updates).length + 1}`, [
      ...Object.values(updates),
      id,
    ]);
  }

  const usuario = await db.get('SELECT id, nombre, email, rol FROM usuarios WHERE id = $1', [id]);
  res.json({ usuario });
});

module.exports = router;
