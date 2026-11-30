const fs = require('fs');
const path = require('path');
const { Pool, Client, types } = require('pg');
const config = require('./config');

// Mantener el mismo formato que la versión SQLite para no cambiar los servicios:
// fechas como 'YYYY-MM-DD', horas como ISO 8601 y decimales como number.
types.setTypeParser(1082, (v) => v); // DATE
types.setTypeParser(1114, (v) => new Date(`${v}Z`).toISOString()); // TIMESTAMP
types.setTypeParser(1184, (v) => new Date(v).toISOString()); // TIMESTAMPTZ
types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // NUMERIC
types.setTypeParser(20, (v) => (v === null ? null : Number(v))); // BIGINT (COUNT)

const schema = config.dbSchema ? config.dbSchema.replace(/[^a-zA-Z0-9_]/g, '_') : '';

let pool = null;

const obtenerPool = () => {
  if (!pool) throw new Error('La base de datos no está inicializada. Llama a db.init() primero.');
  return pool;
};

function helpers(client) {
  return {
    query: (text, params) => client.query(text, params),
    get: async (text, params) => (await client.query(text, params)).rows[0],
    all: async (text, params) => (await client.query(text, params)).rows,
    run: async (text, params) => {
      const r = await client.query(text, params);
      return { rowCount: r.rowCount, rows: r.rows, id: r.rows[0]?.id };
    },
  };
}

// Neon (endpoint "-pooler") rechaza parámetros de arranque como search_path.
// Para los schemas aislados (p. ej. el test) usamos la conexión directa, que sí lo soporta.
// Además normalizamos sslmode=require a verify-full (Neon tiene certificado válido y así
// se evita el aviso de deprecación de pg).
function cadenaDeConexion() {
  const u = new URL(config.databaseUrl);
  if (['require', 'prefer', 'verify-ca'].includes(u.searchParams.get('sslmode'))) {
    u.searchParams.set('sslmode', 'verify-full');
  }
  if (schema) u.hostname = u.hostname.replace(/-pooler/, '');
  return u.toString();
}

async function conClienteBootstrap(fn) {
  const cliente = new Client({ connectionString: cadenaDeConexion() });
  await cliente.connect();
  try {
    return await fn(cliente);
  } finally {
    await cliente.end();
  }
}

const db = {
  query: (text, params) => obtenerPool().query(text, params),
  get: async (text, params) => (await obtenerPool().query(text, params)).rows[0],
  all: async (text, params) => (await obtenerPool().query(text, params)).rows,
  run: async (text, params) => {
    const r = await obtenerPool().query(text, params);
    return { rowCount: r.rowCount, rows: r.rows, id: r.rows[0]?.id };
  },

  // Ejecuta fn dentro de una transacción. fn recibe helpers ligados al mismo cliente
  // (get/all/run/query) para que el rollback deshaga todo si algo falla.
  async tx(fn) {
    const cliente = await obtenerPool().connect();
    try {
      await cliente.query('BEGIN');
      const resultado = await fn(helpers(cliente));
      await cliente.query('COMMIT');
      return resultado;
    } catch (e) {
      await cliente.query('ROLLBACK');
      throw e;
    } finally {
      cliente.release();
    }
  },

  async init() {
    if (pool) return;
    if (schema) {
      await conClienteBootstrap((c) => c.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`));
    }
    const opciones = { connectionString: cadenaDeConexion(), max: config.dbPoolMax };
    if (schema) opciones.options = `-csearch_path=${schema}`;
    pool = new Pool(opciones);
    pool.on('error', (e) => console.error('[db] error en cliente inactivo', e.message));
    const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await pool.query(sql);
  },

  async close() {
    if (!pool) return;
    await pool.end();
    pool = null;
  },

  // Solo para el test: borra el schema aislado al terminar.
  async dropSchema() {
    if (!schema) return;
    await conClienteBootstrap((c) => c.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`));
  },
};

module.exports = db;
