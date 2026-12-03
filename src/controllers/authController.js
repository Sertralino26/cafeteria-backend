const { firmar, requireAuth } = require('../auth');
const { login, registro } = require('../services/authService');

// POST /api/auth/login -> valida credenciales y firma JWT.
async function loginHandler(req, res) {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const u = await login(email, password);
  res.json({
    token: firmar(u),
    usuario: { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol },
  });
}

// POST /api/auth/registro -> crea un ALUMNO nuevo.
async function registroHandler(req, res) {
  const nombre = String(req.body?.nombre ?? '').trim();
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const nuevo = await registro(nombre, email, password);
  res.status(201).json({ id: nuevo.id, nombre: nuevo.nombre, email: nuevo.email, rol: nuevo.rol });
}

// GET /api/auth/me -> usuario actual validado por el middleware requireAuth.
function meHandler(req, res) {
  res.json(req.user);
}

module.exports = { loginHandler, registroHandler, meHandler };
