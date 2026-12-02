# PropPilot · CRM inmobiliario con IA (backend)

API en NestJS de PropPilot: gestión de inmuebles, clientes y visitas con IA integrada (Claude).
El frontend (Angular) está en [PropPilot](https://github.com/CristianCervera/PropPilot); allí se
describen las funciones de IA desde el punto de vista del usuario.

> El proyecto está dividido en dos repositorios. Para trabajar en local, clónalos uno junto al otro:
>
> ```bash
> git clone git@github.com:CristianCervera/PropPilot.git frontend
> git clone git@github.com:CristianCervera/PropPilot-back.git backend
> ```

| Capa | Tecnología |
|---|---|
| API | NestJS 12 (TypeScript, ESM), validación con Zod |
| Base de datos | PostgreSQL con Drizzle ORM. En desarrollo, **PGlite** (Postgres embebido, sin instalar nada) |
| IA | Claude Opus 5.5 vía `@anthropic-ai/sdk` |

## Puesta en marcha

```bash
npm install
cp .env.example .env        # añade tu ANTHROPIC_API_KEY
npm run start:dev           # http://localhost:3000/api  (en WSL sobre /mnt/c: npm run start:dev:wsl)
```

La primera vez se crea la base de datos en `.data/pglite` con datos de demostración.
Acceso: **admin@proppilot.dev / proppilot**.

Sin `ANTHROPIC_API_KEY` todo el CRM funciona y las funciones de IA responden 503 con un aviso.

### Producción

- `NODE_ENV=production` y `JWT_SECRET` con al menos 32 caracteres aleatorios
  (`openssl rand -hex 32`). **Sin él la API no arranca.**
- `DATABASE_URL=postgres://…`. Las migraciones (`drizzle/`) se aplican al arrancar.
- Sirve el frontend y la API bajo el mismo dominio (o subdominios del mismo sitio) y por HTTPS:
  las cookies de sesión son `SameSite=Strict` y `Secure` en producción.
- Detrás de un proxy inverso, define `TRUST_PROXY` para que los límites de peticiones vean la IP real.

Todas las variables están documentadas en [`.env.example`](.env.example).

Si cambias `src/db/schema.ts`, genera una migración con `npm run db:generate` y súbela con el cambio
(la CI falla si el esquema y las migraciones no coinciden).

## Seguridad

- **Sesión en cookies `httpOnly`**: un token de acceso (JWT, 15 min) y un token de refresco
  opaco (30 días, solo se envía a `/api/auth`). El refresco **rota** en cada uso y en la base de
  datos solo se guarda su SHA-256, así que se puede revocar: `POST /api/auth/logout` (esta sesión)
  o `POST /api/auth/logout-all` (todas las del agente).
- **CSRF**: toda petición que modifica datos debe llevar la cabecera `X-Requested-With`
  (el frontend la añade siempre). Un formulario de otro sitio no puede ponerla.
- **Permisos**: un administrador puede borrar cualquier inmueble, cliente o visita; un agente solo
  los que tiene asignados (403 en otro caso).
- **Límites de peticiones** (`@nestjs/throttler`): por agente autenticado, o por IP si no hay
  sesión. Más estrictos en el login (`LOGIN_RATE_LIMIT`) y en los endpoints de IA (`AI_RATE_LIMIT`),
  que cuestan dinero.
- **Subida de imágenes**: el tipo se detecta por el contenido del fichero (no por el nombre ni el
  `Content-Type` del cliente), se guarda con un nombre aleatorio y extensión propia, y solo después de
  comprobar que el inmueble existe. `/uploads` se sirve con `nosniff` y una CSP `sandbox`. Al borrar
  un inmueble o quitar fotos de la galería se borran los ficheros que ya nadie usa.
- **Cabeceras** con `helmet` (CSP, `nosniff`, `X-Frame-Options`, sin `X-Powered-By`…).

## Copiloto

Agente con herramientas sobre el CRM con respuestas en streaming (SSE) y conversaciones guardadas
en la base de datos:

- El historial se reenvía tal cual en cada turno (incluidos los bloques de razonamiento) y usa la
  **compactación del servidor** (`compact-2026-01-12`): cuando la conversación se acerca al límite de
  contexto, la API resume los turnos antiguos, así que las conversaciones largas no crecen sin fin.
- Una conversación solo puede tener **un turno en curso**: un segundo envío simultáneo recibe 409.
- Si el modelo rechaza una petición, la API la reintenta con un modelo alternativo
  (`server-side-fallback`).

## Idiomas

El frontend envía `X-Lang` en cada petición. Errores, motivos del matching y todas las respuestas
de la IA (copiloto incluido) llegan en ese idioma (`src/common/i18n.ts`). Los datos que introduce
la agencia no se traducen.

## Tests

```bash
npm test              # unitarios: matching, validación, auth, permisos, subidas, Claude (sin red)
npm run test:e2e      # integración: API completa sobre PGlite en memoria + seed
npm run test:all      # ambos
npm run lint
```

Los tests no llaman a Claude ni necesitan `ANTHROPIC_API_KEY`: los de IA usan un Claude simulado
que devuelve respuestas guionizadas, incluido el bucle del copiloto con herramientas y streaming SSE.
Cada fichero e2e arranca la API con su propia base de datos en memoria (`PGLITE_DIR=memory://`).
`test/security.e2e-spec.ts` cubre cookies, CSRF, permisos, subidas, límites de peticiones y el
bloqueo de conversaciones.

La CI (GitHub Actions) ejecuta lint, la comprobación de migraciones, todos los tests y la build.

## Estructura

```
src/
  ai/            Claude: búsqueda, anuncios, valoración, insights, briefing
  ai/copilot/    agente con herramientas + streaming SSE
  auth/          login, sesiones (cookies + refresco), guard, permisos
  common/        i18n, validación, subidas, límites de peticiones
  properties/ clients/ visits/ dashboard/ matching/
  db/            esquema Drizzle, conexión (Postgres/PGlite) y seed
  app.setup.ts   middleware HTTP (helmet, cookies, CORS, /uploads), compartido con los tests
drizzle/         migraciones SQL
test/            tests e2e
```
