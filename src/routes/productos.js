const { Router } = require('express');
const db = require('../db');
const { AppError } = require('../errors');
const { requireAuth, requireRol } = require('../auth');

const router = Router();
router.use(requireAuth);

const mapear = (p) => ({
  id: p.id,
  nombre: p.nombre,
  precio: p.precio,
  disponible: !!p.disponible,
  categoria: p.categoria,
  descripcion: p.descripcion,
  imagen_url: p.imagen_url,
});

// Catálogo completo de productos (para que el admin elija al armar el menú del día).
// Lo que ve el alumno para pedir es GET /api/menu.
router.get('/', async (req, res) => {
  const sql = req.user.rol === 'ADMIN'
    ? 'SELECT * FROM productos ORDER BY id'
    : 'SELECT * FROM productos WHERE disponible = true ORDER BY id';
  res.json((await db.all(sql)).map(mapear));
});

// Texto opcional: undefined = no tocar; null o "" = borrar; string = valor.
function textoOpcional(valor, nombre, max) {
  if (valor === undefined) return undefined;
  if (valor === null || valor === '') return null;
  if (typeof valor !== 'string' || valor.trim().length > max) {
    throw new AppError(400, `${nombre} debe ser texto de máximo ${max} caracteres`);
  }
  return valor.trim();
}

function urlImagen(valor) {
  const v = textoOpcional(valor, 'imagen_url', 500);
  if (!v) return v;
  let u;
  try { u = new URL(v); } catch { throw new AppError(400, 'imagen_url no es una URL válida'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new AppError(400, 'imagen_url debe empezar con http:// o https://');
  }
  return v;
}

function validar(body, parcial) {
  const { nombre, precio, disponible } = body;
  const out = {};
  if (!parcial || nombre !== undefined) {
    if (typeof nombre !== 'string' || nombre.trim().length < 2 || nombre.length > 80) {
      throw new AppError(400, 'nombre debe tener entre 2 y 80 caracteres');
    }
    out.nombre = nombre.trim();
  }
  if (!parcial || precio !== undefined) {
    if (typeof precio !== 'number' || !Number.isFinite(precio) || precio < 0 || precio > 1000) {
      throw new AppError(400, 'precio debe ser un número entre 0 y 1000');
    }
    out.precio = precio;
  }
  if (disponible !== undefined) {
    if (typeof disponible !== 'boolean') throw new AppError(400, 'disponible debe ser true o false');
    out.disponible = disponible;
  }
  const extras = {
    categoria: textoOpcional(body.categoria, 'categoria', 40),
    descripcion: textoOpcional(body.descripcion, 'descripcion', 300),
    imagen_url: urlImagen(body.imagen_url),
  };
  for (const [k, v] of Object.entries(extras)) if (v !== undefined) out[k] = v;
  return out;
}

router.post('/', requireRol('ADMIN'), async (req, res) => {
  const d = validar(req.body || {}, false);
  const { id } = await db.run(
    'INSERT INTO productos (nombre, precio, disponible, categoria, descripcion, imagen_url) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
    [d.nombre, d.precio, d.disponible ?? true, d.categoria ?? null, d.descripcion ?? null, d.imagen_url ?? null]
  );
  res.status(201).json(mapear(await db.get('SELECT * FROM productos WHERE id = $1', [id])));
});

router.patch('/:id', requireRol('ADMIN'), async (req, res) => {
  const id = Number(req.params.id);
  const actual = await db.get('SELECT * FROM productos WHERE id = $1', [id]);
  if (!actual) throw new AppError(404, 'Producto no existe');
  const d = { ...actual, ...validar(req.body || {}, true) };
  await db.run(
    'UPDATE productos SET nombre = $1, precio = $2, disponible = $3, categoria = $4, descripcion = $5, imagen_url = $6 WHERE id = $7',
    [d.nombre, d.precio, d.disponible, d.categoria, d.descripcion, d.imagen_url, id]
  );
  res.json(mapear(await db.get('SELECT * FROM productos WHERE id = $1', [id])));
});

module.exports = router;
