const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const usuariosController = require('../controllers/usuariosController');

const router = Router();

router.use(requireAuth);

// GET /api/usuarios -> Listar usuarios (admin)
router.get('/', requireRol('ADMIN'), usuariosController.listar);

// PUT /api/usuarios/:id -> Actualizar usuario (admin)
router.put('/:id', requireRol('ADMIN'), usuariosController.actualizar);

module.exports = router;
