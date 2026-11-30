// Prueba de humo end-to-end: levanta el servidor con un schema aislado y recorre el flujo completo.
// Uso: npm test
process.env.NODE_ENV = 'test';
process.env.PG_SCHEMA = `cafeteria_test_${process.pid}`;
process.env.JWT_SECRET = 'secreto-de-test';

const assert = require('assert/strict');
const { io: conectar } = require('socket.io-client');
const db = require('../src/db');
const { sembrarTodo, PASSWORD_DEMO } = require('../src/seed');
const { iniciar } = require('../src/server');
const { hoy, sumarDias, fechaLocal } = require('../src/fechas');

let base;
let pasadas = 0;

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 2000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (cond()) return true;
    await esperar(10);
  }
  return false;
}

async function api(metodo, ruta, { token, body } = {}) {
  const res = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

async function login(email) {
  const r = await api('POST', '/api/auth/login', { body: { email, password: PASSWORD_DEMO } });
  assert.equal(r.status, 200, `login ${email}`);
  return r.data.token;
}

function socketDe(puerto, token) {
  const s = conectar(`http://localhost:${puerto}`, { auth: { token }, forceNew: true, reconnection: false });
  const eventos = {};
  s.onAny((nombre, datos) => (eventos[nombre] ||= []).push(datos));
  s.eventos = eventos;
  return new Promise((resolve, reject) => {
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}

async function prueba(nombre, fn) {
  try {
    await fn();
    pasadas++;
    console.log(`  ✓ ${nombre}`);
  } catch (e) {
    console.error(`  ✗ ${nombre}\n    ${e.message}`);
    process.exitCode = 1;
    throw e;
  }
}

async function main() {
  await sembrarTodo();
  const { servidor, io } = await iniciar(0);
  const puerto = servidor.address().port;
  base = `http://localhost:${puerto}`;
  const sockets = [];

  try {
    console.log('Autenticación');
    let tAna, tBeto, tCarla, tCocina, tAtencion, tAdmin;
    await prueba('login correcto devuelve token para los 6 roles', async () => {
      [tAna, tBeto, tCarla, tCocina, tAtencion, tAdmin] = await Promise.all(
        ['alumno1', 'alumno2', 'alumno3', 'cocina', 'atencion', 'admin'].map((u) => login(`${u}@utp.edu.pe`))
      );
    });
    await prueba('contraseña mala -> 401', async () => {
      const r = await api('POST', '/api/auth/login', { body: { email: 'alumno1@utp.edu.pe', password: 'mala' } });
      assert.equal(r.status, 401);
    });
    await prueba('sin token / token falso -> 401', async () => {
      assert.equal((await api('GET', '/api/productos')).status, 401);
      assert.equal((await api('GET', '/api/productos', { token: 'abc.def.ghi' })).status, 401);
    });
    await prueba('registro: dominio inválido 400, válido 201 y puede hacer login', async () => {
      const mal = await api('POST', '/api/auth/registro', { body: { nombre: 'Pepe', email: 'pepe@gmail.com', password: 'clave12345' } });
      assert.equal(mal.status, 400);
      const bien = await api('POST', '/api/auth/registro', { body: { nombre: 'Pepe', email: 'pepe@utp.edu.pe', password: 'clave12345' } });
      assert.equal(bien.status, 201);
      assert.equal(bien.data.rol, 'ALUMNO');
      const dup = await api('POST', '/api/auth/registro', { body: { nombre: 'Pepe', email: 'pepe@utp.edu.pe', password: 'clave12345' } });
      assert.equal(dup.status, 409);
    });

    console.log('WebSocket: autenticación y salas');
    let sAna, sBeto, sCocina, sAtencion;
    await prueba('socket sin token o con token falso es rechazado', async () => {
      await assert.rejects(socketDe(puerto, undefined), /No autorizado/);
      await assert.rejects(socketDe(puerto, 'falso'), /No autorizado/);
    });
    await prueba('sockets válidos conectan', async () => {
      [sAna, sBeto, sCocina, sAtencion] = await Promise.all([
        socketDe(puerto, tAna), socketDe(puerto, tBeto), socketDe(puerto, tCocina), socketDe(puerto, tAtencion),
      ]);
      sockets.push(sAna, sBeto, sCocina, sAtencion);
    });

    console.log('Catálogo');
    let tandas, productos;
    await prueba('productos y tandas disponibles', async () => {
      productos = (await api('GET', '/api/productos', { token: tAna })).data;
      tandas = (await api('GET', '/api/tandas', { token: tAna })).data;
      assert.ok(productos.length >= 5);
      assert.ok(tandas.length >= 3);
      assert.ok(tandas.every((t) => t.abierta && t.cupos_disponibles === 10));
    });
    await prueba('alumno no puede crear productos ni tandas (403)', async () => {
      assert.equal((await api('POST', '/api/productos', { token: tAna, body: { nombre: 'X', precio: 1 } })).status, 403);
      assert.equal((await api('POST', '/api/tandas', { token: tAna, body: {} })).status, 403);
    });

    console.log('Menú semanal');
    const fechas = [0, 1, 2].map((n) => sumarDias(hoy(), n));
    const itemsTodos = () => productos.map((p) => ({ producto_id: p.id }));
    await prueba('el alumno NO puede editar el menú (403)', async () => {
      const r = await api('PUT', '/api/menu/semana', { token: tAna, body: { dias: [{ fecha: fechas[0], items: itemsTodos() }] } });
      assert.equal(r.status, 403);
      assert.equal((await api('PUT', `/api/menu/${fechas[0]}`, { token: tCocina, body: { items: [] } })).status, 403);
    });
    await prueba('admin arma el menú de 3 días en una sola llamada; los alumnos reciben menu:actualizado', async () => {
      const dias = fechas.map((fecha) => ({ fecha, items: itemsTodos() }));
      const r = await api('PUT', '/api/menu/semana', { token: tAdmin, body: { dias } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.dias.length, 3);
      assert.ok(await hasta(() => sAna.eventos['menu:actualizado']?.length === 3));
      assert.deepEqual(sAna.eventos['menu:actualizado'].map((e) => e.fecha).sort(), fechas);
    });
    await prueba('el alumno ve el menú del día con precio, categoría, descripción, imagen_url y stock', async () => {
      const r = await api('GET', `/api/menu?fecha=${fechas[0]}`, { token: tAna });
      assert.equal(r.status, 200);
      assert.equal(r.data.fecha, fechas[0]);
      assert.equal(r.data.items.length, productos.length);
      const it = r.data.items[0];
      for (const campo of ['producto_id', 'nombre', 'precio', 'categoria', 'descripcion', 'imagen_url', 'stock', 'agotado']) {
        assert.ok(campo in it, `falta ${campo}`);
      }
      assert.equal(it.stock, null, 'sin límite');
      assert.equal(it.agotado, false);
      assert.equal((await api('GET', '/api/menu', { token: tAna })).data.fecha, hoy(), 'por defecto, hoy');
    });
    await prueba('menú semanal: 7 días que empiezan en lunes', async () => {
      const r = await api('GET', '/api/menu/semana', { token: tAna });
      assert.equal(r.status, 200);
      assert.equal(r.data.dias.length, 7);
      assert.equal(new Date(`${r.data.desde}T00:00:00Z`).getUTCDay(), 1, 'debe empezar en lunes');
      assert.equal(r.data.hasta, sumarDias(r.data.desde, 6));
      const otra = await api('GET', `/api/menu/semana?desde=${fechas[0]}`, { token: tAna });
      assert.equal(otra.data.dias[0].fecha, fechas[0]);
      assert.equal(otra.data.dias[0].items.length, productos.length);
    });
    await prueba('validaciones del menú: pasado, producto inexistente, repetido, stock negativo, fecha mala', async () => {
      const put = (fecha, items) => api('PUT', `/api/menu/${fecha}`, { token: tAdmin, body: { items } });
      assert.equal((await put(sumarDias(hoy(), -1), [{ producto_id: productos[0].id }])).status, 400);
      assert.equal((await put(fechas[1], [{ producto_id: 9999 }])).status, 400);
      assert.equal((await put(fechas[1], [{ producto_id: productos[0].id }, { producto_id: productos[0].id }])).status, 400);
      assert.equal((await put(fechas[1], [{ producto_id: productos[0].id, stock: -1 }])).status, 400);
      assert.equal((await put('2026-13-45', [])).status, 400);
      assert.equal((await put('mañana', [])).status, 400);
      // todo-o-nada: si un día de la semana es inválido, no se guarda ninguno
      const antes = (await api('GET', `/api/menu?fecha=${fechas[1]}`, { token: tAna })).data.items.length;
      const mal = await api('PUT', '/api/menu/semana', {
        token: tAdmin,
        body: { dias: [{ fecha: fechas[1], items: [] }, { fecha: sumarDias(hoy(), -3), items: [] }] },
      });
      assert.equal(mal.status, 400);
      assert.equal((await api('GET', `/api/menu?fecha=${fechas[1]}`, { token: tAna })).data.items.length, antes);
    });
    await prueba('imagen_url: el admin la guarda y aparece en el menú; esquemas peligrosos se rechazan', async () => {
      const url = 'https://ejemplo.com/fotos/menu-del-dia.jpg';
      const patch = (body) => api('PATCH', `/api/productos/${productos[0].id}`, { token: tAdmin, body });
      const ok = await patch({ imagen_url: url, categoria: 'Almuerzos', descripcion: 'Entrada y segundo' });
      assert.equal(ok.status, 200, JSON.stringify(ok.data));
      assert.equal(ok.data.imagen_url, url);
      const item = (await api('GET', `/api/menu?fecha=${fechas[0]}`, { token: tAna })).data.items
        .find((i) => i.producto_id === productos[0].id);
      assert.equal(item.imagen_url, url);
      assert.equal((await patch({ imagen_url: 'javascript:alert(1)' })).status, 400);
      assert.equal((await patch({ imagen_url: 'no es una url' })).status, 400);
      assert.equal((await api('PATCH', `/api/productos/${productos[0].id}`, { token: tAna, body: { imagen_url: url } })).status, 403);
    });

    console.log('Pedidos');
    const T1 = () => tandas[0].id;
    let pedidoAna;
    await prueba('alumno crea pedido: 201, total correcto, código de 4 dígitos', async () => {
      const r = await api('POST', '/api/pedidos', {
        token: tAna,
        body: { tanda_id: T1(), items: [{ producto_id: productos[0].id, cantidad: 1 }, { producto_id: productos[4].id, cantidad: 2 }], nota: 'sin ají' },
      });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      pedidoAna = r.data;
      assert.equal(pedidoAna.estado, 'PENDIENTE');
      assert.match(pedidoAna.codigo_entrega, /^\d{4}$/);
      assert.equal(pedidoAna.total, productos[0].precio + productos[4].precio * 2);
      assert.equal(pedidoAna.items.length, 2);
    });
    await prueba('cocina y atención reciben pedido:nuevo SIN código; el otro alumno no recibe nada', async () => {
      assert.ok(await hasta(() => sCocina.eventos['pedido:nuevo']?.length === 1 && sAtencion.eventos['pedido:nuevo']?.length === 1));
      assert.equal(sCocina.eventos['pedido:nuevo'][0].id, pedidoAna.id);
      assert.equal('codigo_entrega' in sCocina.eventos['pedido:nuevo'][0], false);
      await esperar(150);
      assert.equal(sBeto.eventos['pedido:nuevo'], undefined);
    });
    await prueba('todos reciben tanda:actualizada con cupos 9', async () => {
      assert.ok(await hasta(() => sBeto.eventos['tanda:actualizada']?.length >= 1));
      assert.equal(sBeto.eventos['tanda:actualizada'].at(-1).cupos_disponibles, 9);
    });
    await prueba('pedido duplicado en la misma tanda -> 409 y no consume cupo', async () => {
      const r = await api('POST', '/api/pedidos', { token: tAna, body: { tanda_id: T1(), items: [{ producto_id: productos[1].id, cantidad: 1 }] } });
      assert.equal(r.status, 409);
      const t = (await api('GET', '/api/tandas', { token: tAna })).data.find((x) => x.id === T1());
      assert.equal(t.cupos_usados, 1);
    });
    await prueba('validaciones: items vacío, cantidad 0, producto inexistente, tanda inexistente', async () => {
      const mandar = (body) => api('POST', '/api/pedidos', { token: tBeto, body });
      assert.equal((await mandar({ tanda_id: T1(), items: [] })).status, 400);
      assert.equal((await mandar({ tanda_id: T1(), items: [{ producto_id: productos[0].id, cantidad: 0 }] })).status, 400);
      assert.equal((await mandar({ tanda_id: T1(), items: [{ producto_id: 9999, cantidad: 1 }] })).status, 400);
      assert.equal((await mandar({ tanda_id: 9999, items: [{ producto_id: productos[0].id, cantidad: 1 }] })).status, 404);
      const t = (await api('GET', '/api/tandas', { token: tAna })).data.find((x) => x.id === T1());
      assert.equal(t.cupos_usados, 1, 'los pedidos inválidos no deben consumir cupo');
    });
    await prueba('cocina/atención no pueden crear pedidos (403)', async () => {
      const r = await api('POST', '/api/pedidos', { token: tCocina, body: { tanda_id: T1(), items: [{ producto_id: productos[0].id, cantidad: 1 }] } });
      assert.equal(r.status, 403);
    });
    await prueba('tablero staff lista el pedido sin código; alumno no puede ver el tablero', async () => {
      const r = await api('GET', '/api/pedidos', { token: tAtencion });
      assert.equal(r.status, 200);
      assert.ok(r.data.some((p) => p.id === pedidoAna.id && p.alumno === 'Ana Alumna'));
      assert.ok(r.data.every((p) => !('codigo_entrega' in p)));
      assert.equal((await api('GET', '/api/pedidos', { token: tAna })).status, 403);
    });
    await prueba('alumno ve solo lo suyo (otro alumno -> 403)', async () => {
      assert.equal((await api('GET', `/api/pedidos/${pedidoAna.id}`, { token: tAna })).status, 200);
      assert.equal((await api('GET', `/api/pedidos/${pedidoAna.id}`, { token: tBeto })).status, 403);
      const mios = (await api('GET', '/api/pedidos/mios', { token: tAna })).data;
      assert.equal(mios.length, 1);
      assert.equal(mios[0].codigo_entrega, pedidoAna.codigo_entrega);
    });

    console.log('Flujo de estados');
    const cambiar = (token, id, estado, codigo) => api('PATCH', `/api/pedidos/${id}/estado`, { token, body: { estado, codigo } });
    await prueba('alumno no puede marcar LISTO (403); cocina no puede saltar a LISTO (409)', async () => {
      assert.equal((await cambiar(tAna, pedidoAna.id, 'EN_PREPARACION')).status, 403);
      assert.equal((await cambiar(tCocina, pedidoAna.id, 'LISTO')).status, 409);
    });
    await prueba('cocina: PENDIENTE -> EN_PREPARACION -> LISTO y la alumna recibe ambos eventos', async () => {
      assert.equal((await cambiar(tCocina, pedidoAna.id, 'EN_PREPARACION')).status, 200);
      const r = await cambiar(tCocina, pedidoAna.id, 'LISTO');
      assert.equal(r.status, 200);
      assert.equal('codigo_entrega' in r.data, false);
      assert.ok(await hasta(() => sAna.eventos['pedido:actualizado']?.length === 2));
      assert.deepEqual(sAna.eventos['pedido:actualizado'].map((p) => p.estado), ['EN_PREPARACION', 'LISTO']);
      assert.ok(await hasta(() => sAtencion.eventos['pedido:actualizado']?.length === 2));
      assert.equal(sBeto.eventos['pedido:actualizado'], undefined, 'otro alumno no debe enterarse');
    });
    await prueba('entrega: sin código o código malo -> 422; cocina no puede entregar -> 403', async () => {
      assert.equal((await cambiar(tAtencion, pedidoAna.id, 'ENTREGADO')).status, 422);
      assert.equal((await cambiar(tAtencion, pedidoAna.id, 'ENTREGADO', '0000')).status, 422);
      assert.equal((await cambiar(tCocina, pedidoAna.id, 'ENTREGADO', pedidoAna.codigo_entrega)).status, 403);
    });
    await prueba('entrega con código correcto -> ENTREGADO y sale del tablero', async () => {
      const r = await cambiar(tAtencion, pedidoAna.id, 'ENTREGADO', pedidoAna.codigo_entrega);
      assert.equal(r.status, 200);
      assert.equal(r.data.estado, 'ENTREGADO');
      const activos = (await api('GET', '/api/pedidos', { token: tCocina })).data;
      assert.ok(!activos.some((p) => p.id === pedidoAna.id));
      assert.equal((await cambiar(tAtencion, pedidoAna.id, 'NO_RECOGIDO')).status, 409, 'estado final no cambia');
    });

    console.log('Cupos y concurrencia');
    let tandaChica, ganadores, perdedor;
    await prueba('admin crea tanda de 2 cupos', async () => {
      const r = await api('POST', '/api/tandas', {
        token: tAdmin,
        body: { hora_entrega: new Date(Date.now() + 90 * 60000).toISOString(), cupo_max: 2 },
      });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      tandaChica = r.data;
    });
    await prueba('3 alumnos piden a la vez la tanda de 2 cupos: exactamente 2 ganan', async () => {
      const pedir = (token) => api('POST', '/api/pedidos', { token, body: { tanda_id: tandaChica.id, items: [{ producto_id: productos[3].id, cantidad: 1 }] } });
      const tokens = [tAna, tBeto, tCarla];
      const rs = await Promise.all(tokens.map(pedir));
      const codigos = rs.map((r) => r.status).sort();
      assert.deepEqual(codigos, [201, 201, 409], JSON.stringify(rs.map((r) => r.data)));
      ganadores = rs.map((r, i) => ({ token: tokens[i], pedido: r.data })).filter((_, i) => rs[i].status === 201);
      perdedor = tokens[rs.findIndex((r) => r.status === 409)];
      const t = (await api('GET', '/api/tandas', { token: tAna })).data.find((x) => x.id === tandaChica.id);
      assert.equal(t.cupos_usados, 2);
      assert.equal(t.abierta, false);
    });
    await prueba('un alumno no puede cancelar el pedido de otro (403)', async () => {
      const r = await cambiar(perdedor, ganadores[0].pedido.id, 'CANCELADO');
      assert.equal(r.status, 403);
    });
    await prueba('cancelar libera el cupo y el alumno que quedó fuera ya puede tomarlo', async () => {
      const r = await cambiar(ganadores[0].token, ganadores[0].pedido.id, 'CANCELADO');
      assert.equal(r.status, 200);
      assert.equal(r.data.estado, 'CANCELADO');
      let t = (await api('GET', '/api/tandas', { token: tAna })).data.find((x) => x.id === tandaChica.id);
      assert.equal(t.cupos_usados, 1);
      assert.equal(t.abierta, true);
      const nuevo = await api('POST', '/api/pedidos', {
        token: perdedor,
        body: { tanda_id: tandaChica.id, items: [{ producto_id: productos[3].id, cantidad: 1 }] },
      });
      assert.equal(nuevo.status, 201, JSON.stringify(nuevo.data));
      t = (await api('GET', '/api/tandas', { token: tAna })).data.find((x) => x.id === tandaChica.id);
      assert.equal(t.cupos_usados, 2);
    });
    await prueba('quien canceló puede volver a pedir en la misma tanda (el índice único ignora cancelados)', async () => {
      const t = await api('POST', '/api/tandas', {
        token: tAdmin,
        body: { hora_entrega: new Date(Date.now() + 120 * 60000).toISOString(), cupo_max: 5 },
      });
      const pedir = () => api('POST', '/api/pedidos', {
        token: tCarla,
        body: { tanda_id: t.data.id, items: [{ producto_id: productos[0].id, cantidad: 1 }] },
      });
      const primero = await pedir();
      assert.equal(primero.status, 201);
      assert.equal((await pedir()).status, 409, 'mientras está activo, no se puede duplicar');
      assert.equal((await cambiar(tCarla, primero.data.id, 'CANCELADO')).status, 200);
      const otra = await pedir();
      assert.equal(otra.status, 201, JSON.stringify(otra.data));
      const final = (await api('GET', '/api/tandas', { token: tAna })).data.find((x) => x.id === t.data.id);
      assert.equal(final.cupos_usados, 1, 'el cupo del cancelado se liberó y el nuevo pedido usa uno solo');
    });
    await prueba('tanda ya cerrada (hora muy cercana) rechaza pedidos (409)', async () => {
      const cerca = await api('POST', '/api/tandas', {
        token: tAdmin,
        body: { hora_entrega: new Date(Date.now() + 5 * 60000).toISOString(), cierre_minutos_antes: 10 },
      });
      assert.equal(cerca.status, 201);
      const r = await api('POST', '/api/pedidos', { token: tCarla, body: { tanda_id: cerca.data.id, items: [{ producto_id: productos[0].id, cantidad: 1 }] } });
      assert.equal(r.status, 409);
      assert.match(r.data.error, /cerró/);
    });

    console.log('Stock del menú');
    await prueba('solo se pide lo que está en el menú del día de la tanda; el stock se descuenta, se agota y se devuelve al cancelar', async () => {
      const t = await api('POST', '/api/tandas', {
        token: tAdmin,
        body: { hora_entrega: new Date(Date.now() + 150 * 60000).toISOString(), cupo_max: 5 },
      });
      assert.equal(t.status, 201);
      const fecha = fechaLocal(Date.parse(t.data.hora_entrega));
      const [pA, pB] = productos;
      const set = await api('PUT', `/api/menu/${fecha}`, { token: tAdmin, body: { items: [{ producto_id: pA.id, stock: 2 }] } });
      assert.equal(set.status, 200, JSON.stringify(set.data));
      const pedir = (token, pid, cantidad) =>
        api('POST', '/api/pedidos', { token, body: { tanda_id: t.data.id, items: [{ producto_id: pid, cantidad }] } });
      const estado = async () => ({
        item: (await api('GET', `/api/menu?fecha=${fecha}`, { token: tAna })).data.items.find((i) => i.producto_id === pA.id),
        tanda: (await api('GET', '/api/tandas', { token: tAna })).data.find((x) => x.id === t.data.id),
      });

      const fuera = await pedir(tBeto, pB.id, 1);
      assert.equal(fuera.status, 400, 'producto que no está en el menú de ese día');
      assert.match(fuera.data.error, /menú/);
      const exceso = await pedir(tBeto, pA.id, 3);
      assert.equal(exceso.status, 409, 'más de lo que hay en stock');
      assert.match(exceso.data.error, /stock/);
      let e = await estado();
      assert.equal(e.item.stock, 2, 'un pedido rechazado no consume stock');
      assert.equal(e.tanda.cupos_usados, 0, 'ni cupo');

      const bueno = await pedir(tBeto, pA.id, 2);
      assert.equal(bueno.status, 201, JSON.stringify(bueno.data));
      e = await estado();
      assert.equal(e.item.stock, 0);
      assert.equal(e.item.agotado, true);
      assert.equal(e.tanda.cupos_usados, 1);
      assert.equal((await pedir(tCarla, pA.id, 1)).status, 409, 'agotado');
      assert.equal((await estado()).tanda.cupos_usados, 1, 'el rechazo por stock tampoco deja cupo tomado');

      const cancel = await cambiar(tBeto, bueno.data.id, 'CANCELADO');
      assert.equal(cancel.status, 200);
      e = await estado();
      assert.equal(e.item.stock, 2, 'cancelar devuelve el stock');
      assert.equal(e.item.agotado, false);
      assert.equal(e.tanda.cupos_usados, 0);
      assert.equal((await pedir(tCarla, pA.id, 1)).status, 201, 'ya hay stock otra vez');
    });
    await prueba('pedidos simultáneos por el último stock: no se sobrevende', async () => {
      const t = await api('POST', '/api/tandas', {
        token: tAdmin,
        body: { hora_entrega: new Date(Date.now() + 180 * 60000).toISOString(), cupo_max: 5 },
      });
      const fecha = fechaLocal(Date.parse(t.data.hora_entrega));
      await api('PUT', `/api/menu/${fecha}`, { token: tAdmin, body: { items: [{ producto_id: productos[0].id, stock: 1 }] } });
      const pedir = (token) => api('POST', '/api/pedidos', {
        token, body: { tanda_id: t.data.id, items: [{ producto_id: productos[0].id, cantidad: 1 }] },
      });
      const rs = await Promise.all([pedir(tAna), pedir(tBeto), pedir(tCarla)]);
      assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409]);
      const item = (await api('GET', `/api/menu?fecha=${fecha}`, { token: tAna })).data.items[0];
      assert.equal(item.stock, 0);
    });

    console.log('Reportes');
    const rangoReporte = `desde=${hoy()}&hasta=${sumarDias(hoy(), 2)}`;
    await prueba('reportes: resumen devuelve KPIs y el alumno no tiene acceso (403)', async () => {
      const r = await api('GET', `/api/reportes/resumen?${rangoReporte}`, { token: tAdmin });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.ok(r.data.pedidos.total >= 1);
      assert.ok(r.data.ventas.ingresos > 0);
      assert.equal((await api('GET', `/api/reportes/resumen?${rangoReporte}`, { token: tAna })).status, 403);
    });
    await prueba('reportes: ventas por día/semana/mes y ranking de productos/categorías', async () => {
      for (const agrupar of ['dia', 'semana', 'mes']) {
        const r = await api('GET', `/api/reportes/ventas?${rangoReporte}&agrupar=${agrupar}`, { token: tAdmin });
        assert.equal(r.status, 200, JSON.stringify(r.data));
        assert.equal(r.data.agrupar, agrupar);
        assert.ok(Array.isArray(r.data.serie));
      }
      const prod = await api('GET', `/api/reportes/productos?${rangoReporte}`, { token: tAdmin });
      assert.equal(prod.status, 200);
      assert.ok(prod.data.items.length >= 1);
      const cat = await api('GET', `/api/reportes/categorias?${rangoReporte}`, { token: tAdmin });
      assert.equal(cat.status, 200);
      assert.ok(cat.data.items.length >= 1);
    });
    await prueba('reportes: menú/stock muestra vendido, restante y agotado', async () => {
      const r = await api('GET', `/api/reportes/menu?${rangoReporte}`, { token: tAdmin });
      assert.equal(r.status, 200);
      assert.ok(r.data.items.length >= 1);
      const it = r.data.items[0];
      for (const campo of ['fecha', 'producto_id', 'nombre', 'categoria', 'stock_restante', 'sin_limite', 'agotado', 'vendido', 'pedidos']) {
        assert.ok(campo in it, `falta ${campo}`);
      }
    });
    await prueba('reportes: exportación CSV y validación de filtros', async () => {
      const res = await fetch(`${base}/api/reportes/productos?${rangoReporte}&formato=csv`, {
        headers: { Authorization: `Bearer ${tAdmin}` },
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /text\/csv/);
      assert.match(await res.text(), /producto_id,.*ingresos/);
      assert.equal((await api('GET', '/api/reportes/ventas?desde=mala', { token: tAdmin })).status, 400);
      assert.equal((await api('GET', '/api/reportes/ventas?agrupar=anio', { token: tAdmin })).status, 400);
      assert.equal((await api('GET', '/api/reportes/resumen?formato=xml', { token: tAdmin })).status, 400);
    });

    console.log('Chat cocina <-> atención');
    await prueba('mensaje de cocina llega a atención y cocina; el alumno ni lo recibe ni puede enviar', async () => {
      const ack = await sCocina.emitWithAck('chat:enviar', { texto: '¿Cuántos faltan para la tanda de las 13:15?' });
      assert.equal(ack.ok, true);
      assert.ok(await hasta(() => sAtencion.eventos['chat:mensaje']?.length === 1));
      assert.equal(sAtencion.eventos['chat:mensaje'][0].rol, 'COCINA');
      const ackAna = await sAna.emitWithAck('chat:enviar', { texto: 'hola' });
      assert.equal(ackAna.ok, false);
      await esperar(150);
      assert.equal(sAna.eventos['chat:mensaje'], undefined);
      assert.equal(sAna.eventos['chat:historial'], undefined);
    });
    await prueba('mensaje vacío rechazado', async () => {
      assert.equal((await sAtencion.emitWithAck('chat:enviar', { texto: '   ' })).ok, false);
    });

    console.log('Robustez');
    await prueba('JSON roto -> 400; ruta inexistente -> 404; id no numérico -> 400', async () => {
      const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{roto' });
      assert.equal(r.status, 400);
      assert.equal((await api('GET', '/api/nada', { token: tAna })).status, 404);
      assert.equal((await api('GET', '/api/pedidos/abc', { token: tAna })).status, 400);
    });
  } finally {
    sockets.forEach((s) => s.close());
    io.close();
    await new Promise((r) => servidor.close(r));
    await db.close();
    await db.dropSchema();
  }
  console.log(`\n${pasadas} pruebas OK`);
}

main().catch((e) => {
  console.error('\nFALLÓ la prueba de humo:', e);
  process.exit(1);
});
