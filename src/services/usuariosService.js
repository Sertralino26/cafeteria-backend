const bcrypt = require('bcryptjs');
const db = require('../db');
const { AppError } = require('../errors');

// Lista usuarios (solo ADMIN accede vía controller con requireRol).
async function listar() {
  const usuarios = await db.all('SELECT id, nombre, email, rol FROM usuarios ORDER BY id');
  return usuarios;
}

// Actualiza campos permitidos de un usuario (nombre, email, password, rol).
async function actualizar(id, body = {}) {
  const idNum = Number(id);
  if (!Number.isInteger(idNum)) throw new AppError(400, 'id inválido');
  const u = await db.get('SELECT * FROM usuarios WHERE id = $1', [idNum]);
  if (!u) throw new AppError(404, 'Usuario no encontrado');

  const updates = {};
  if (body.nombre !== undefined) updates.nombre = String(body.nombre);
  if (body.email !== undefined) updates.email = String(body.email).trim().toLowerCase();
  if (body.password) updates.password_hash = bcrypt.hashSync(String(body.password), 10);
  if (body.rol !== undefined) updates.rol = String(body.rol);

  if (Object.keys(updates).length) {
    const setClause = Object.keys(updates).map((k, i) => `${k} = $${i + 1}`).join(', ');
    await db.run(`UPDATE usuarios SET ${setClause} WHERE id = $${Object.keys(updates).length + 1}`, [
      ...Object.values(updates),
      idNum,
    ]);
  }

  const usuario = await db.get('SELECT id, nombre, email, rol FROM usuarios WHERE id = $1', [idNum]);
  return { usuario };
}

module.exports = { listar, actualizar };
