const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const tandas = require('../services/tandas');
const sockets = require('../sockets');
const { AppError } = require('../errors');

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => res.json(await tandas.listar(req.query.fecha)));

router.post('/', requireRol('ADMIN'), async (req, res) => {
  const t = await tandas.crear(req.body || {});
  sockets.tandaActualizada(t);
  res.status(201).json(t);
});

router.delete('/:id', requireRol('ADMIN'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new AppError(400, 'id inválido');
  const tanda = await tandas.eliminar(id);
  res.status(200).json({ mensaje: 'Tanda eliminada correctamente', tanda });
});

module.exports = router;
