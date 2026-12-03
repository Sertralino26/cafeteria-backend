const { Router } = require('express');

const router = Router();

router.use('/auth', require('./auth'));
router.use('/productos', require('./productos'));
router.use('/menu', require('./menu'));
router.use('/tandas', require('./tandas'));
router.use('/usuarios', require('./usuarios'));
router.use('/pedidos', require('./pedidos'));
router.use('/reportes', require('./reportes'));

module.exports = router;
