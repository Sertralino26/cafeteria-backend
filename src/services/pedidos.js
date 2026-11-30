const crypto = require('crypto');
const db = require('../db');
const { AppError } = require('../errors');
const { fechaLocal } = require('../fechas');

const ESTADOS_ACTIVOS = ['PENDIENTE', 'EN_PREPARACION', 'LISTO'];

// estado actual -> estado nuevo -> roles que pueden hacer esa transición
const TRANSICIONES = {
  PENDIENTE: { EN_PREPARACION: ['COCINA', 'ADMIN'], CANCELADO: ['ALUMNO', 'ADMIN'] },
  EN_PREPARACION: { LISTO: ['COCINA', 'ADMIN'], CANCELADO: ['ADMIN'] },
  LISTO: { ENTREGADO: ['ATENCION', 'ADMIN'], NO_RECOGIDO: ['ATENCION', 'ADMIN'] },
};

const SELECT_PEDIDO = `
  SELECT p.id, p.usuario_id, u.nombre AS alumno, p.tanda_id, t.hora_entrega,
         p.estado, p.codigo_entrega, p.nota, p.total, p.creado_en, p.actualizado_en
  FROM pedidos p
  JOIN usuarios u ON u.id = p.usuario_id
  JOIN tandas t ON t.id = p.tanda_id`;

const ahora = () => new Date().toISOString();

// Agrega los items a cada pedido. Oculta codigo_entrega salvo que se pida explícitamente.
async function hidratar(filas, { incluirCodigo }) {
  if (!filas.length) return [];
  const ids = filas.map((f) => f.id);
  const marcadores = ids.map((_, i) => `$${i + 1}`).join(',');
  const items = await db.all(
    `SELECT d.pedido_id, d.producto_id, pr.nombre, d.cantidad, d.precio_unitario
     FROM detalle_pedido d JOIN productos pr ON pr.id = d.producto_id
     WHERE d.pedido_id IN (${marcadores})
     ORDER BY d.id`,
    ids
  );
  const porPedido = new Map();
  for (const it of items) {
    if (!porPedido.has(it.pedido_id)) porPedido.set(it.pedido_id, []);
    const { pedido_id, ...resto } = it;
    porPedido.get(pedido_id).push(resto);
  }
  return filas.map((f) => {
    const { codigo_entrega, ...resto } = f;
    return { ...resto, ...(incluirCodigo ? { codigo_entrega } : {}), items: porPedido.get(f.id) || [] };
  });
}

async function obtener(id, { incluirCodigo = false } = {}) {
  const fila = await db.get(`${SELECT_PEDIDO} WHERE p.id = $1`, [id]);
  return fila ? (await hidratar([fila], { incluirCodigo }))[0] : undefined;
}

async function listarActivos() {
  const marcadores = ESTADOS_ACTIVOS.map((_, i) => `$${i + 1}`).join(',');
  const filas = await db.all(
    `${SELECT_PEDIDO} WHERE p.estado IN (${marcadores})
     ORDER BY t.hora_entrega, p.id`,
    ESTADOS_ACTIVOS
  );
  return hidratar(filas, { incluirCodigo: false });
}

async function listarDeUsuario(usuarioId) {
  const filas = await db.all(`${SELECT_PEDIDO} WHERE p.usuario_id = $1 ORDER BY p.id DESC`, [usuarioId]);
  return hidratar(filas, { incluirCodigo: true });
}

// ---------- Crear pedido ----------

function validarEntrada({ tanda_id, items, nota }) {
  if (!Number.isInteger(tanda_id)) throw new AppError(400, 'tanda_id debe ser un entero');
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
    throw new AppError(400, 'items debe ser una lista de 1 a 20 productos');
  }
  const cantidades = new Map(); // producto_id -> cantidad (junta duplicados)
  for (const it of items) {
    if (!Number.isInteger(it?.producto_id)) throw new AppError(400, 'Cada item necesita producto_id entero');
    if (!Number.isInteger(it?.cantidad) || it.cantidad < 1 || it.cantidad > 10) {
      throw new AppError(400, 'cantidad debe ser un entero entre 1 y 10');
    }
    cantidades.set(it.producto_id, (cantidades.get(it.producto_id) || 0) + it.cantidad);
  }
  if (nota !== undefined && nota !== null && (typeof nota !== 'string' || nota.length > 200)) {
    throw new AppError(400, 'nota debe ser texto de máximo 200 caracteres');
  }
  return { tanda_id, cantidades, nota: nota || null };
}

const crearTx = (usuarioId, { tanda_id, cantidades, nota }) =>
  db.tx(async (tx) => {
    const tanda = await tx.get('SELECT * FROM tandas WHERE id = $1', [tanda_id]);
    if (!tanda) throw new AppError(404, 'La tanda no existe');
    const cierraEn = Date.parse(tanda.hora_entrega) - tanda.cierre_minutos_antes * 60000;
    if (Date.now() >= cierraEn) throw new AppError(409, 'La tanda ya cerró pedidos');

    // Solo se puede pedir lo que está en el menú del DÍA de la tanda (no del día en que se pide).
    const fecha = fechaLocal(Date.parse(tanda.hora_entrega));
    let total = 0;
    const lineas = [];
    for (const [productoId, cantidad] of cantidades) {
      const prod = await tx.get(
        `SELECT p.id, p.nombre, p.precio, m.stock
         FROM menu_dia m JOIN productos p ON p.id = m.producto_id
         WHERE m.fecha = $1 AND m.producto_id = $2 AND p.disponible = true`,
        [fecha, productoId]
      );
      if (!prod) throw new AppError(400, `El producto ${productoId} no está en el menú del ${fecha}`);
      if (prod.stock !== null) {
        // Descuento ATÓMICO de stock: si otro pedido se llevó lo último, no cambia ninguna fila.
        const r = await tx.run(
          'UPDATE menu_dia SET stock = stock - $1 WHERE fecha = $2 AND producto_id = $3 AND stock IS NOT NULL AND stock >= $4',
          [cantidad, fecha, productoId, cantidad]
        );
        if (r.rowCount === 0) throw new AppError(409, `No hay stock suficiente de "${prod.nombre}"`);
      }
      total += prod.precio * cantidad;
      lineas.push({ productoId, cantidad, precio: prod.precio });
    }

    // Reserva de cupo ATÓMICA: el WHERE evita sobrevender aunque lleguen pedidos simultáneos.
    const reserva = await tx.run(
      'UPDATE tandas SET cupos_usados = cupos_usados + 1 WHERE id = $1 AND cupos_usados < cupo_max',
      [tanda_id]
    );
    if (reserva.rowCount === 0) throw new AppError(409, 'La tanda está llena');

    const codigo = String(crypto.randomInt(1000, 10000));
    const ts = ahora();
    const { id } = await tx.run(
      `INSERT INTO pedidos (usuario_id, tanda_id, estado, codigo_entrega, nota, total, creado_en, actualizado_en)
       VALUES ($1, $2, 'PENDIENTE', $3, $4, $5, $6, $7)
       RETURNING id`,
      [usuarioId, tanda_id, codigo, nota, Math.round(total * 100) / 100, ts, ts]
    );
    for (const l of lineas) {
      await tx.run(
        'INSERT INTO detalle_pedido (pedido_id, producto_id, cantidad, precio_unitario) VALUES ($1, $2, $3, $4)',
        [id, l.productoId, l.cantidad, l.precio]
      );
    }
    return id;
  });

async function crear(usuarioId, entrada) {
  const datos = validarEntrada(entrada || {});
  let id;
  try {
    id = await crearTx(usuarioId, datos); // si algo falla, el rollback también deshace la reserva del cupo
  } catch (e) {
    if (e.code === '23505') {
      throw new AppError(409, 'Ya tienes un pedido activo en esta tanda');
    }
    throw e;
  }
  return obtener(id, { incluirCodigo: true });
}

// ---------- Cambiar estado ----------

const cambiarEstadoTx = (user, pedidoId, nuevo, codigo) =>
  db.tx(async (tx) => {
    const p = await tx.get('SELECT * FROM pedidos WHERE id = $1', [pedidoId]);
    if (!p) throw new AppError(404, 'El pedido no existe');

    const roles = TRANSICIONES[p.estado]?.[nuevo];
    if (!roles) throw new AppError(409, `No se puede pasar de ${p.estado} a ${nuevo}`);
    if (!roles.includes(user.rol)) throw new AppError(403, 'Tu rol no puede hacer este cambio');
    if (user.rol === 'ALUMNO' && p.usuario_id !== user.id) throw new AppError(403, 'Ese pedido no es tuyo');
    if (nuevo === 'ENTREGADO' && user.rol !== 'ADMIN' && String(codigo ?? '') !== p.codigo_entrega) {
      throw new AppError(422, 'Código de entrega incorrecto');
    }

    // "AND estado = $4" protege contra dos cambios simultáneos sobre el mismo pedido.
    const r = await tx.run('UPDATE pedidos SET estado = $1, actualizado_en = $2 WHERE id = $3 AND estado = $4', [
      nuevo,
      ahora(),
      pedidoId,
      p.estado,
    ]);
    if (r.rowCount === 0) throw new AppError(409, 'El pedido cambió de estado, vuelve a intentar');

    // Cancelar libera el cupo y devuelve el stock (NO_RECOGIDO no: la comida ya se preparó).
    if (nuevo === 'CANCELADO') {
      await tx.run('UPDATE tandas SET cupos_usados = cupos_usados - 1 WHERE id = $1 AND cupos_usados > 0', [p.tanda_id]);
      const tanda = await tx.get('SELECT hora_entrega FROM tandas WHERE id = $1', [p.tanda_id]);
      const fecha = fechaLocal(Date.parse(tanda.hora_entrega));
      const lineas = await tx.all('SELECT producto_id, cantidad FROM detalle_pedido WHERE pedido_id = $1', [pedidoId]);
      for (const l of lineas) {
        await tx.run('UPDATE menu_dia SET stock = stock + $1 WHERE fecha = $2 AND producto_id = $3 AND stock IS NOT NULL', [
          l.cantidad,
          fecha,
          l.producto_id,
        ]);
      }
    }
    return p.tanda_id;
  });

async function cambiarEstado(user, pedidoId, nuevoEstado, codigo) {
  if (typeof nuevoEstado !== 'string') throw new AppError(400, 'estado es obligatorio');
  const tandaId = await cambiarEstadoTx(user, pedidoId, nuevoEstado, codigo);
  return { pedido: await obtener(pedidoId, { incluirCodigo: true }), tandaId };
}

module.exports = { obtener, listarActivos, listarDeUsuario, crear, cambiarEstado, ESTADOS_ACTIVOS };
