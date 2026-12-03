const { Router } = require('express');
const { loginHandler, registroHandler, meHandler } = require('../controllers/authController');
const { requireAuth } = require('../auth');

const router = Router();

router.post('/login', loginHandler);
router.post('/registro', registroHandler);
router.get('/me', requireAuth, meHandler);

module.exports = router;
