CREATE TABLE IF NOT EXISTS usuarios (
  id            SERIAL PRIMARY KEY,
  nombre        TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  rol           TEXT NOT NULL CHECK (rol IN ('ALUMNO','COCINA','ATENCION','ADMIN','SUSPENDIDO')),
  creado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS productos (
  id          SERIAL PRIMARY KEY,
  nombre      TEXT NOT NULL,
  precio      NUMERIC(10,2) NOT NULL CHECK (precio >= 0),
  disponible  BOOLEAN NOT NULL DEFAULT true,
  categoria   TEXT,
  descripcion TEXT,
  imagen_url  TEXT
);

-- Menú por día: qué productos se ofrecen cada fecha (hora local, YYYY-MM-DD) y cuánto stock hay.
-- stock NULL = sin límite. Los productos son el catálogo; esta tabla es lo que ve el alumno.
CREATE TABLE IF NOT EXISTS menu_dia (
  fecha       DATE NOT NULL,
  producto_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  stock       INTEGER CHECK (stock IS NULL OR stock >= 0),
  PRIMARY KEY (fecha, producto_id)
);

-- Una tanda es una ventana de entrega con cupo limitado (ej. 13:15, 10 pedidos).
CREATE TABLE IF NOT EXISTS tandas (
  id                   SERIAL PRIMARY KEY,
  hora_entrega         TIMESTAMPTZ NOT NULL,              -- ISO 8601 en UTC
  cupo_max             INTEGER NOT NULL CHECK (cupo_max > 0),
  cupos_usados         INTEGER NOT NULL DEFAULT 0 CHECK (cupos_usados >= 0),
  cierre_minutos_antes INTEGER NOT NULL DEFAULT 10 CHECK (cierre_minutos_antes >= 0),
  CHECK (cupos_usados <= cupo_max)
);

CREATE TABLE IF NOT EXISTS pedidos (
  id             SERIAL PRIMARY KEY,
  usuario_id     INTEGER NOT NULL REFERENCES usuarios(id),
  tanda_id       INTEGER NOT NULL REFERENCES tandas(id),
  estado         TEXT NOT NULL DEFAULT 'PENDIENTE'
                 CHECK (estado IN ('PENDIENTE','EN_PREPARACION','LISTO','ENTREGADO','CANCELADO','NO_RECOGIDO')),
  codigo_entrega TEXT NOT NULL,
  nota           TEXT,
  total          NUMERIC(10,2) NOT NULL,
  creado_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS detalle_pedido (
  id              SERIAL PRIMARY KEY,
  pedido_id       INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  producto_id     INTEGER NOT NULL REFERENCES productos(id),
  cantidad        INTEGER NOT NULL CHECK (cantidad > 0),
  precio_unitario NUMERIC(10,2) NOT NULL
);

-- Un alumno no puede acaparar cupos: máximo un pedido no cancelado por tanda.
CREATE UNIQUE INDEX IF NOT EXISTS ux_pedido_activo_por_tanda
  ON pedidos (usuario_id, tanda_id) WHERE estado <> 'CANCELADO';

CREATE INDEX IF NOT EXISTS ix_pedidos_estado ON pedidos (estado);
CREATE INDEX IF NOT EXISTS ix_pedidos_usuario ON pedidos (usuario_id);
CREATE INDEX IF NOT EXISTS ix_pedidos_tanda ON pedidos (tanda_id);
