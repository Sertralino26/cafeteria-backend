const { autenticarToken } = require('./auth');

let io = null;
const historialChat = []; // en memoria, últimos 50 mensajes (se pierde al reiniciar)

const sinCodigo = ({ codigo_entrega, ...resto }) => resto;

function salasDe(u) {
  switch (u.rol) {
    case 'ALUMNO': return [`alumno:${u.id}`];
    case 'COCINA': return ['cocina', 'staff'];
    case 'ATENCION': return ['atencion', 'staff'];
    case 'ADMIN': return ['cocina', 'atencion', 'staff'];
    default: return [];
  }
}

function init(servidorIo) {
  io = servidorIo;

  // Auth del WebSocket: el cliente manda el JWT en el handshake -> io(url, { auth: { token } })
  io.use((socket, next) => {
    autenticarToken(socket.handshake.auth?.token)
      .then((user) => {
        socket.data.user = user;
        next();
      })
      .catch(() => next(new Error('No autorizado')));
  });

  io.on('connection', (socket) => {
    const u = socket.data.user;
    salasDe(u).forEach((sala) => socket.join(sala));
    if (u.rol !== 'ALUMNO') socket.emit('chat:historial', historialChat);

    // Chat cocina <-> atención (solo personal)
    socket.on('chat:enviar', (payload, ack) => {
      const responder = typeof ack === 'function' ? ack : () => {};
      if (u.rol === 'ALUMNO') return responder({ ok: false, error: 'Sin permiso' });
      const texto = typeof payload?.texto === 'string' ? payload.texto.trim() : '';
      if (!texto || texto.length > 500) return responder({ ok: false, error: 'Mensaje vacío o muy largo' });
      const msg = { de: u.nombre, rol: u.rol, texto, ts: new Date().toISOString() };
      historialChat.push(msg);
      if (historialChat.length > 50) historialChat.shift();
      io.to('staff').emit('chat:mensaje', msg);
      responder({ ok: true });
    });
  });
}

// --- Eventos de dominio (se emiten DESPUÉS de guardar en la BD) ---

function pedidoNuevo(pedido) {
  io?.to('cocina').to('atencion').emit('pedido:nuevo', sinCodigo(pedido));
}

function pedidoActualizado(pedido) {
  io?.to('cocina').to('atencion').emit('pedido:actualizado', sinCodigo(pedido));
  io?.to(`alumno:${pedido.usuario_id}`).emit('pedido:actualizado', pedido); // el alumno sí ve su código
}

function tandaActualizada(tanda) {
  io?.emit('tanda:actualizada', tanda);
}

// Avisa que el menú (o el stock) de una fecha cambió, para que el front vuelva a pedir GET /api/menu?fecha=
function menuActualizado(fecha) {
  io?.emit('menu:actualizado', { fecha });
}

module.exports = { init, pedidoNuevo, pedidoActualizado, tandaActualizada, menuActualizado, sinCodigo };
