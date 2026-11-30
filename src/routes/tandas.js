const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const tandas = require('../services/tandas');
const sockets = require('../sockets');

const router = Router();
router.use(requireAuth);

router.get('/', async (_req, res) => res.json(await tandas.listar()));

router.post('/', requireRol('ADMIN'), async (req, res) => {
  const t = await tandas.crear(req.body || {});
  sockets.tandaActualizada(t);
  res.status(201).json(t);
});

module.exports = router;
