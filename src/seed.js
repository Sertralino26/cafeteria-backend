// Uso:
//   npm run seed     -> borra TODO y deja datos de demo (usuarios, productos, menú de 7 días, tandas nuevas)
//   npm run tandas   -> agrega tandas nuevas para las próximas horas y completa el menú de los días
//                       que no tengan ninguno (no borra pedidos ni toca menús ya armados)
const bcrypt = require('bcryptjs');
const db = require('./db');
const config = require('./config');
const { hoy, sumarDias } = require('./fechas');

const PASSWORD_DEMO = 'demo1234';

const USUARIOS = [
  ['Ana Alumna', 'alumno1@utp.edu.pe', 'ALUMNO'],
  ['Beto Alumno', 'alumno2@utp.edu.pe', 'ALUMNO'],
  ['Carla Alumna', 'alumno3@utp.edu.pe', 'ALUMNO'],
  ['Cocina Central', 'cocina@utp.edu.pe', 'COCINA'],
  ['Mostrador', 'atencion@utp.edu.pe', 'ATENCION'],
  ['Administrador', 'admin@utp.edu.pe', 'ADMIN'],
];

// [nombre, precio, categoría, descripción]  (imagen_url se agrega después con PATCH /api/productos/:id)
const PRODUCTOS = [
  ['Menú del día', 9.5, 'Almuerzos', 'Entrada, segundo y refresco'],
  ['Arroz con pollo', 11.0, 'Almuerzos', 'Con ensalada criolla'],
  ['Lomo saltado', 13.0, 'Almuerzos', 'Con arroz y papas fritas'],
  ['Ensalada César', 8.0, 'Almuerzos', 'Pollo, crutones y parmesano'],
  ['Sándwich de pollo', 7.0, 'Snacks', 'Pan ciabatta, pollo deshilachado y palta'],
  ['Empanada de carne', 4.0, 'Snacks', 'Horneada'],
  ['Jugo de naranja', 4.5, 'Bebidas', 'Natural, 350 ml'],
  ['Café americano', 3.5, 'Bebidas', null],
];

async function sembrarTandas({ cantidad = 6, cupo = 10 } = {}, tx = db) {
  // Tandas cada 5 min empezando ~45 min desde ahora (redondeado a múltiplo de 5 min).
  const base = Math.ceil((Date.now() + 45 * 60000) / 300000) * 300000;
  for (let i = 0; i < cantidad; i++) {
    await tx.run('INSERT INTO tandas (hora_entrega, cupo_max, cierre_minutos_antes) VALUES ($1, $2, $3)', [
      new Date(base + i * 5 * 60000).toISOString(),
      cupo,
      config.cierreMinutos,
    ]);
  }
}

// Menú de demo para los próximos días: bebidas y snacks fijos (sin límite) + 2 almuerzos rotativos con stock.
// Los días que ya tienen menú no se tocan.
async function sembrarMenu(dias = 7, tx = db) {
  const prods = await tx.all('SELECT id, categoria FROM productos ORDER BY id');
  const almuerzos = prods.filter((p) => p.categoria === 'Almuerzos');
  const fijos = prods.filter((p) => p.categoria !== 'Almuerzos');
  if (!almuerzos.length) return;
  for (let i = 0; i < dias; i++) {
    const fecha = sumarDias(hoy(), i);
    const existe = await tx.get('SELECT 1 FROM menu_dia WHERE fecha = $1', [fecha]);
    if (existe) continue;
    for (const p of fijos) {
      await tx.run('INSERT INTO menu_dia (fecha, producto_id, stock) VALUES ($1, $2, $3)', [fecha, p.id, null]);
    }
    await tx.run('INSERT INTO menu_dia (fecha, producto_id, stock) VALUES ($1, $2, $3)', [
      fecha,
      almuerzos[i % almuerzos.length].id,
      30,
    ]);
    await tx.run('INSERT INTO menu_dia (fecha, producto_id, stock) VALUES ($1, $2, $3)', [
      fecha,
      almuerzos[(i + 1) % almuerzos.length].id,
      25,
    ]);
  }
}

async function sembrarTodo() {
  await db.init();
  await db.tx(async (tx) => {
    await tx.query(
      'TRUNCATE detalle_pedido, pedidos, tandas, menu_dia, productos, usuarios RESTART IDENTITY CASCADE'
    );
    const hash = bcrypt.hashSync(PASSWORD_DEMO, 10);
    for (const [n, e, r] of USUARIOS) {
      await tx.run('INSERT INTO usuarios (nombre, email, password_hash, rol) VALUES ($1, $2, $3, $4)', [n, e, hash, r]);
    }
    for (const [n, p, c, d] of PRODUCTOS) {
      await tx.run('INSERT INTO productos (nombre, precio, categoria, descripcion) VALUES ($1, $2, $3, $4)', [n, p, c, d]);
    }
    await sembrarMenu(7, tx);
    await sembrarTandas({}, tx);
  });
}

module.exports = { sembrarTodo, sembrarTandas, sembrarMenu, PASSWORD_DEMO };

if (require.main === module) {
  (async () => {
    await db.init();
    if (process.argv.includes('--tandas')) {
      await db.tx(async (tx) => {
        await sembrarTandas({}, tx);
        await sembrarMenu(7, tx);
      });
      console.log('Tandas nuevas agregadas y menú completado para los próximos 7 días.');
    } else {
      await sembrarTodo();
      console.log('BD reiniciada con datos de demo.');
      console.log(`Usuarios (password: ${PASSWORD_DEMO}):`);
      USUARIOS.forEach(([n, e, r]) => console.log(`  ${r.padEnd(8)} ${e}`));
    }
    await db.close();
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
