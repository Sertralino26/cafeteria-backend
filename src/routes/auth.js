const { Router } = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const config = require('../config');
const { AppError } = require('../errors');
const { firmar, requireAuth } = require('../auth');

const router = Router();

// Hash de relleno: así el login tarda lo mismo exista o no el correo.
const HASH_FALSO = bcrypt.hashSync('relleno-no-usar', 10);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/login', async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const u = await db.get('SELECT * FROM usuarios WHERE email = $1', [email]);
  const ok = bcrypt.compareSync(password, u ? u.password_hash : HASH_FALSO);
  if (!u || !ok) throw new AppError(401, 'Correo o contraseña incorrectos');
  if (u.rol === 'SUSPENDIDO') throw new AppError(401, 'La cuenta está suspendida');
  res.json({
    token: firmar(u),
    usuario: { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol },
  });
});

// Auto-registro: solo crea ALUMNOS. Cocina/atención/admin se crean por seed o directo en la BD.
router.post('/registro', async (req, res) => {
  const nombre = String(req.body?.nombre ?? '').trim();
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (nombre.length < 2 || nombre.length > 80) throw new AppError(400, 'El nombre debe tener entre 2 y 80 caracteres');
  if (!EMAIL_RE.test(email)) throw new AppError(400, 'Correo inválido');
  if (config.emailDomain && !email.endsWith(`@${config.emailDomain}`)) {
    throw new AppError(400, `Solo se permiten correos @${config.emailDomain}`);
  }
  if (password.length < 8) throw new AppError(400, 'La contraseña debe tener al menos 8 caracteres');
  if (await db.get('SELECT 1 FROM usuarios WHERE email = $1', [email])) {
    throw new AppError(409, 'Ese correo ya está registrado');
  }
  const { id } = await db.run(
    "INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ($1, $2, $3, 'ALUMNO') RETURNING id",
    [nombre, email, bcrypt.hashSync(password, 10)]
  );
  res.status(201).json({ id, nombre, email, rol: 'ALUMNO' });
});

router.get('/me', requireAuth, (req, res) => res.json(req.user));

module.exports = router;
