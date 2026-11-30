const path = require('path');
require('dotenv').config({ quiet: true });

const config = {
  port: Number(process.env.PORT) || 3000,
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-cambiame-en-produccion',
  jwtExpires: process.env.JWT_EXPIRES || '1h',
  // Cadena de conexión de Neon/Postgres. Ejemplo en .env.example.
  databaseUrl: process.env.DATABASE_URL,
  // Schema de Postgres (vacío = public). El test usa uno aislado para no tocar datos reales.
  dbSchema: process.env.PG_SCHEMA || '',
  dbPoolMax: Number(process.env.DB_POOL_MAX) || 10,
  // Dominio permitido para el auto-registro de alumnos. Vacío = cualquiera.
  emailDomain: (process.env.EMAIL_DOMAIN ?? 'utp.edu.pe').trim().toLowerCase(),
  corsOrigin: process.env.CORS_ORIGIN || '*',
  // Minutos antes de la hora de entrega en que se cierra la tanda a nuevos pedidos.
  cierreMinutos: Number(process.env.CIERRE_MINUTOS) || 10,
  // Diferencia de la hora local respecto a UTC, en minutos (Lima = -300). Define "qué día es hoy" para el menú.
  utcOffsetMinutes: process.env.UTC_OFFSET_MINUTES !== undefined ? Number(process.env.UTC_OFFSET_MINUTES) : -300,
};

if (!process.env.JWT_SECRET && process.env.NODE_ENV !== 'test') {
  console.warn('[config] JWT_SECRET no definido: usando secreto de desarrollo. Defínelo en .env');
}

if (!config.databaseUrl) {
  throw new Error('Falta DATABASE_URL (cadena de conexión de Neon/Postgres). Configúrala en .env');
}

module.exports = config;
