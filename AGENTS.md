# SlotForge — Project Instructions

## Architecture Rules (Enforced by CI)
- `apps/api/src/modules/*` are strict bounded contexts (`identity`, `scheduling`, `billing`, `notifications`). Cross-module imports are allowed **only** through a module's `index.ts` public facade.
- `**/domain/**` layers must stay pure TypeScript (no Fastify, `pg`, `infrastructure/`, or `http/` imports).
- `apps/web` communicates with the backend exclusively through `@slotforge/contracts`.
- Every tenant-scoped database operation must execute inside `withTenantTransaction(tenantId, ...)` using the non-superuser `slotforge_app` PostgreSQL role so Row-Level Security (RLS) is actively enforced.

## Key Commands (Windows PowerShell: use `npm.cmd`)
- Start infra (Postgres 16 + Jaeger): `docker compose -f infra/docker-compose.yml up -d`
- Migrate & seed: `npm.cmd run db:migrate; npm.cmd run db:seed`
- Build all workspaces: `npm.cmd run build`
- Architecture fitness test: `npm.cmd run test:arch`
- Unit tests: `npm.cmd run test:unit`
- Integration tests (requires Postgres): `npm.cmd run test:integration`
- Full dev stack (API `:3001`, Worker, Web `:5173`): `npm.cmd run dev`
