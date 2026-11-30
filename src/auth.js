const jwt = require('jsonwebtoken');
const db = require('./db');
const config = require('./config');
const { AppError } = require('./errors');

function firmar(usuario) {
  return jwt.sign({ sub: usuario.id, rol: usuario.rol }, config.jwtSecret, {
    expiresIn: config.jwtExpires,
  });
}

// Valida el token y devuelve el usuario ACTUAL de la BD (el rol sale de la BD, no del token,
// así que si borras o cambias a un usuario el efecto es inmediato).
async function autenticarToken(token) {
  if (!token || typeof token !== 'string') throw new AppError(401, 'Falta el token');
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    throw new AppError(401, 'Token inválido o expirado');
  }
  const usuario = await db.get('SELECT id, nombre, email, rol FROM usuarios WHERE id = $1', [payload.sub]);
  if (!usuario) throw new AppError(401, 'Usuario no existe');
  return usuario;
}

async function requireAuth(req, _res, next) {
  const [esquema, token] = (req.headers.authorization || '').split(' ');
  req.user = await autenticarToken(esquema === 'Bearer' ? token : null);
  next();
}

function requireRol(...roles) {
  return (req, _res, next) => {
    if (!roles.includes(req.user.rol)) throw new AppError(403, 'No tienes permiso para esto');
    next();
  };
}

module.exports = { firmar, autenticarToken, requireAuth, requireRol };
