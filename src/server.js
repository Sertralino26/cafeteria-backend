const http = require('http');
const { Server } = require('socket.io');
const config = require('./config');
const db = require('./db');
const { crearApp } = require('./app');
const sockets = require('./sockets');

async function iniciar(puerto = config.port) {
  await db.init();

  // Primera ejecución con BD vacía: siembra datos de demo automáticamente.
  const { n } = await db.get('SELECT COUNT(*) AS n FROM usuarios');
  if (Number(n) === 0) {
    await require('./seed').sembrarTodo();
    console.log('BD vacía: se cargaron datos de demo (password de todos: demo1234)');
  }
  const servidor = http.createServer(crearApp());
  const io = new Server(servidor, { cors: { origin: config.corsOrigin } });
  sockets.init(io);
  return new Promise((resolve) => servidor.listen(puerto, () => resolve({ servidor, io })));
}

module.exports = { iniciar };

if (require.main === module) {
  iniciar()
    .then(({ servidor }) => {
      console.log(`API + WebSocket escuchando en http://localhost:${servidor.address().port}`);
    })
    .catch((e) => {
      console.error('No se pudo iniciar el servidor:', e);
      process.exit(1);
    });
}
