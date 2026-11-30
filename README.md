# Cafetería Universitaria — Backend

API REST + WebSocket para pedidos por **tandas de entrega** (ej. 13:15 y 13:20, 10 pedidos por tanda).
Node.js · Express 5 · PostgreSQL (Neon) · JWT · socket.io

## Arranque rápido

```bash
npm install
cp .env.example .env      # configura DATABASE_URL (Neon) y cambia JWT_SECRET
npm run seed              # BD de demo (usuarios, productos, tandas)
npm start                 # http://localhost:3000
npm test                  # prueba end-to-end (37 verificaciones)
```

- `DATABASE_URL` es la cadena de conexión **pooled** de Neon (Project → Connect). Las tablas se crean solas al arrancar.
- **Antes de la demo corre `npm run seed`** (o `npm run tandas` para solo agregar tandas y completar el menú de los próximos días, sin borrar pedidos). Las tandas se generan relativas a la hora actual y se cierran 10 min antes de su hora; si la BD es de ayer, todas estarán cerradas.
- **Los días sin menú armado no permiten pedidos**, así que corre `npm run tandas` o arma el menú desde la API.
- Si arrancas con la BD vacía, `npm start` siembra los datos de demo solo.
- `npm test` usa un schema aislado (`cafeteria_test_<pid>`) y lo borra al terminar, así que no toca los datos reales. Por eso el test requiere la conexión **directa** de Neon (se obtiene quitando `-pooler` del host); el resto de la app usa el pooler.

### Usuarios de demo (contraseña `demo1234`)

| Rol | Correo |
|---|---|
| ALUMNO | alumno1@utp.edu.pe, alumno2@…, alumno3@… |
| COCINA | cocina@utp.edu.pe |
| ATENCION | atencion@utp.edu.pe |
| ADMIN | admin@utp.edu.pe |

## Menú semanal

Dos conceptos separados:

- **Catálogo (`productos`)**: todo lo que la cafetería puede vender, con `nombre`, `precio`, `categoria`, `descripcion` e **`imagen_url`** (un link `http(s)://`, no se suben archivos). Lo mantiene el ADMIN.
- **Menú del día (`menu_dia`)**: qué productos del catálogo se ofrecen cada **fecha** y con cuánto **stock** (`null` = sin límite). Es lo que ve el alumno y lo único que se puede pedir.

Flujo del admin para armar la semana:

```bash
# 1) (opcional) ponerle foto a un producto
PATCH /api/productos/1    { "imagen_url": "https://…/lomo.jpg", "categoria": "Almuerzos", "descripcion": "Con arroz" }

# 2) armar varios días de una vez (todo-o-nada: si un día es inválido no se guarda ninguno)
PUT /api/menu/semana
{ "dias": [
    { "fecha": "2026-11-10", "items": [ { "producto_id": 1, "stock": 30 }, { "producto_id": 7 } ] },
    { "fecha": "2026-11-11", "items": [ { "producto_id": 2, "stock": 25 }, { "producto_id": 7 } ] }
] }

# 3) o corregir un solo día (reemplaza TODO el menú de ese día; items: [] lo vacía)
PUT /api/menu/2026-11-10  { "items": [ { "producto_id": 3, "stock": 20 } ] }
```

Lo que ve el alumno: `GET /api/menu?fecha=2026-11-10` (por defecto hoy) o `GET /api/menu/semana?desde=2026-11-09` (7 días; por defecto, desde el lunes de esta semana).

Reglas:
- Las fechas son **días locales** (`YYYY-MM-DD`, Lima por defecto; cámbialo con `UTC_OFFSET_MINUTES`). El menú que aplica a un pedido es el del **día de la tanda**, no el día en que se pide.
- No se puede editar un día pasado ni armar más de 60 días adelante.
- El stock se descuenta **atómicamente** al pedir, se rechaza con 409 si no alcanza, y se **devuelve al cancelar** (`NO_RECOGIDO` no lo devuelve).
- ⚠️ `PUT` reemplaza el día completo: si lo usas a mitad del día, el `stock` que mandes **pisa el stock restante**.
- Un producto con `disponible: false` en el catálogo desaparece del menú de todos los días.

## Flujo de un pedido

```
PENDIENTE ──cocina──▶ EN_PREPARACION ──cocina──▶ LISTO ──atención + código──▶ ENTREGADO
    │                                              └──atención──▶ NO_RECOGIDO
    └──alumno (solo propio)──▶ CANCELADO   (libera el cupo)
```

Transiciones fuera de este mapa devuelven **409**; transiciones válidas hechas por un rol incorrecto devuelven **403**.

## Endpoints REST

Todos (salvo login/registro/health) requieren `Authorization: Bearer <token>`.

| Método y ruta | Rol | Descripción |
|---|---|---|
| `POST /api/auth/login` | — | `{email, password}` → `{token, usuario}` |
| `POST /api/auth/registro` | — | Crea un ALUMNO (valida dominio de correo, clave ≥ 8) |
| `GET /api/auth/me` | todos | Usuario actual |
| `GET /api/menu?fecha=` | todos | **Menú del día** con stock (lo que el alumno puede pedir) |
| `GET /api/menu/semana?desde=` | todos | Menú de 7 días |
| `PUT /api/menu/:fecha` | ADMIN | Reemplaza el menú de un día |
| `PUT /api/menu/semana` | ADMIN | Arma varios días: `{dias:[{fecha, items:[{producto_id, stock?}]}]}` |
| `GET /api/productos` | todos | Catálogo (ADMIN ve todos, incluso no disponibles) |
| `POST /api/productos`, `PATCH /api/productos/:id` | ADMIN | Crear / editar (nombre, precio, disponible, categoria, descripcion, imagen_url) |
| `GET /api/tandas` | todos | Tandas con `cupos_disponibles` y `abierta` |
| `POST /api/tandas` | ADMIN | `{hora_entrega (ISO), cupo_max?, cierre_minutos_antes?}` |
| `POST /api/pedidos` | ALUMNO | `{tanda_id, items:[{producto_id, cantidad}], nota?}` → incluye `codigo_entrega` |
| `GET /api/pedidos/mios` | ALUMNO | Mis pedidos (con código) |
| `GET /api/pedidos` | COCINA, ATENCION, ADMIN | Pedidos activos (sin código de entrega) |
| `GET /api/pedidos/:id` | dueño o staff | Detalle |
| `PATCH /api/pedidos/:id/estado` | según transición | `{estado, codigo?}` — `codigo` obligatorio para `ENTREGADO` |

Errores: `{ "error": "mensaje" }` con 400 (validación), 401 (sin/mal token), 403 (rol), 404, 409 (tanda llena/cerrada, estado inválido, duplicado), 422 (código de entrega incorrecto).

## Reportes (solo ADMIN)

Filtros comunes: `desde=YYYY-MM-DD` y `hasta=YYYY-MM-DD` (por defecto, últimos 7 días; máximo 366 días). Las fechas y agrupaciones usan el día local (Lima por defecto). Los ingresos cuentan **solo pedidos `ENTREGADO`**.

| Método y ruta | Descripción |
|---|---|
| `GET /api/reportes` | Índice de reportes disponibles |
| `GET /api/reportes/resumen` | Pedidos por estado, ingresos, ticket promedio y unidades |
| `GET /api/reportes/ventas?agrupar=dia\|semana\|mes` | Serie temporal de ventas (con días en cero) |
| `GET /api/reportes/productos` | Ranking de productos por unidades e ingresos |
| `GET /api/reportes/categorias` | Totales por categoría |
| `GET /api/reportes/menu` | Menú/stock por fecha: vendido, stock restante y agotado |

Exportación CSV: agrega `?formato=csv` a cualquier reporte (se descarga con `Content-Disposition: attachment`).

## WebSocket (socket.io)

Autenticación con el mismo JWT en el handshake:

```js
import { io } from 'socket.io-client';
const socket = io('http://localhost:3000', { auth: { token } });
socket.on('connect_error', (e) => console.log(e.message)); // "No autorizado"
```

Salas automáticas por rol: `alumno:<id>`, `cocina`, `atencion`, `staff` (ADMIN entra a todas las de personal).

| Evento (servidor → cliente) | Quién lo recibe | Contenido |
|---|---|---|
| `pedido:nuevo` | cocina, atención | Pedido completo **sin código** |
| `pedido:actualizado` | cocina, atención, y el alumno dueño (este sí con código) | Pedido con su nuevo estado |
| `tanda:actualizada` | todos | Cupos de la tanda |
| `menu:actualizado` | todos | `{ fecha }`: el menú o el stock de esa fecha cambió → vuelve a pedir `GET /api/menu?fecha=` |
| `chat:mensaje` / `chat:historial` | cocina, atención | Chat del personal |

Enviar chat (solo personal): `socket.emit('chat:enviar', { texto }, (ack) => …)` → `{ ok: true }`.
El historial del chat vive en memoria (últimos 50 mensajes).

## Decisiones de diseño (para defender en la exposición)

- **JWT en vez de sesiones de servidor:** el profe lo enseñó y encaja con un front React separado. Expira en 1 h. El rol se lee de la BD en cada petición (no se confía solo en el token), así que desactivar a un usuario surte efecto de inmediato. Alternativa técnicamente válida: sesión con cookie `HttpOnly`.
- **Stock sin sobreventa:** mismo patrón que los cupos (`UPDATE … SET stock = stock - ? WHERE … AND stock >= ?`) dentro de la misma transacción del pedido: si falla el cupo, el stock o un duplicado, todo se deshace junto. Probado con 3 pedidos simultáneos por la última unidad.
- **Cupos sin sobreventa:** `UPDATE tandas SET cupos_usados = cupos_usados + 1 WHERE id = ? AND cupos_usados < cupo_max` dentro de una transacción; si cambia 0 filas, la tanda está llena. Probado con 3 pedidos simultáneos sobre 2 cupos. Cancelar libera el cupo; `NO_RECOGIDO` no (la comida ya se preparó).
- **Un pedido activo por alumno y tanda:** índice único parcial (ignora cancelados) para que nadie acapare cupos.
- **Código de entrega de 4 dígitos:** solo lo ve el alumno dueño; cocina y atención nunca lo reciben (REST ni WebSocket). Atención debe teclearlo para marcar `ENTREGADO`.
- **REST escribe, WebSocket avisa:** toda la lógica (validación, permisos, transacción) está en REST; los eventos se emiten **después** de guardar.
- **Cambio de estado con guarda optimista:** `UPDATE … WHERE id = ? AND estado = ?` evita que dos cambios simultáneos pisen el mismo pedido.

## Limitaciones conocidas (no están hechas)

- Sin límite de intentos de login (rate limiting), sin refresh tokens, sin HTTPS (usa un proxy en producción).
- Sin pagos: el campo `total` se calcula, pero no se cobra.
- PostgreSQL (Neon) ya soporta varios servidores; para escalar socket.io horizontalmente faltaría su adaptador Redis. El `pool` de `pg` está pensado para el endpoint pooled de Neon.
- El chat no se guarda en BD.
- Horas guardadas en UTC (ISO 8601); el front debe mostrarlas en hora de Lima (UTC−5).
