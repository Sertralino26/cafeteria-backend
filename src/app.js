const express = require('express');
const cors = require('cors');
const config = require('./config');
const { AppError } = require('./errors');
const apiRouter = require('./routes/index');

function crearApp() {
  const app = express();
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '50kb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', apiRouter);

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'Ruta no encontrada')));

  // Manejo de errores centralizado (Express 5 captura también los throw síncronos)
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
    console.error(err);
    res.status(500).json({ error: 'Error interno del servidor' });
  });

  return app;
}

module.exports = { crearApp };
