const { Router } = require('express');
const { requireAuth, requireRol } = require('../auth');
const tandasController = require('../controllers/tandasController');

const router = Router();
router.use(requireAuth);

router.get('/', tandasController.listar);
router.post('/', requireRol('ADMIN'), tandasController.crear);
router.delete('/:id', requireRol('ADMIN'), tandasController.eliminar);

module.exports = router;
