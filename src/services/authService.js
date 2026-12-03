const bcrypt = require('bcryptjs');
const db = require('../db');
const config = require('../config');
const { AppError } = require('../errors');
const { firmar } = require('../auth');

const HASH_FALSO = bcrypt.hashSync('relleno-no-usar', 10);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Valida credenciales y devuelve el usuario (con su password_hash, solo para comparar).
async function login(email, password) {
  const u = await db.get('SELECT * FROM usuarios WHERE email = $1', [email]);
  const ok = bcrypt.compareSync(password, u ? u.password_hash : HASH_FALSO);
  if (!u || !ok) throw new AppError(401, 'Correo o contraseña incorrectos');
  if (u.rol === 'SUSPENDIDO') throw new AppError(401, 'La cuenta está suspendida');
  return u;
}

// Crea un ALUMNO nuevo. Valida datos, dominio de correo y duplicados.
async function registro(nombre, email, password) {
  if (nombre.length < 2 || nombre.length > 80) throw new AppError(400, 'El nombre debe tener entre 2 y 80 caracteres');
  if (!EMAIL_RE.test(email)) throw new AppError(400, 'Correo inválido');
  if (config.emailDomain && !email.endsWith(`@${config.emailDomain}`)) {
    throw new AppError(400, `Solo se permiten correos @${config.emailDomain}`);
  }
  if (password.length < 8) throw new AppError(400, 'La contraseña debe tener al menos 8 caracteres');
  const existe = await db.get('SELECT 1 FROM usuarios WHERE email = $1', [email]);
  if (existe) throw new AppError(409, 'Ese correo ya está registrado');
  const { id } = await db.run(
    "INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ($1, $2, $3, 'ALUMNO') RETURNING id",
    [nombre, email, bcrypt.hashSync(password, 10)]
  );
  return { id, nombre, email, rol: 'ALUMNO' };
}

module.exports = { login, registro };
