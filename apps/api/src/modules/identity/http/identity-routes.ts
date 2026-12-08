import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { LoginRequestSchema, RegisterRequestSchema, type AuthUser, type Role } from '@slotforge/contracts';
import { z } from 'zod';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../../shared/errors.js';
import { hasAllowedRole, verifyJwt } from '../domain/auth.js';
import type { IdentityService } from '../application/identity-service.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export function createAuthGuard(jwtSecret: string) {
  return async function authenticate(request: FastifyRequest): Promise<void> {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Missing Bearer token');
    }
    const token = header.slice('Bearer '.length).trim();
    const claims = verifyJwt(token, jwtSecret);
    if (!claims) {
      throw new UnauthorizedError('Invalid or expired token');
    }
    request.authUser = {
      id: claims.sub,
      tenantId: claims.tenantId,
      tenantSlug: claims.tenantSlug,
      tenantName: claims.tenantName,
      email: claims.email,
      fullName: claims.fullName,
      role: claims.role
    };
  };
}

export function requireRoles(...allowed: Role[]) {
  return async function enforceRoles(request: FastifyRequest): Promise<void> {
    if (!request.authUser) {
      throw new UnauthorizedError();
    }
    if (!hasAllowedRole(request.authUser.role, allowed)) {
      throw new ForbiddenError(`Role '${request.authUser.role}' cannot perform this operation`);
    }
  };
}

const DemoLoginSchema = z.object({
  tenantSlug: z.string().min(1),
  email: z.string().email()
});

export function registerIdentityRoutes(
  app: FastifyInstance,
  service: IdentityService,
  authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
): void {
  app.get('/api/auth/demo-accounts', {
    schema: { tags: ['Identity'], summary: 'List seeded demo personas across tenants' }
  }, async () => {
    const accounts = await service.listDemoAccounts();
    return { accounts };
  });

  app.post('/api/auth/login', {
    schema: { tags: ['Identity'], summary: 'Authenticate with email, password, and tenant slug' }
  }, async (request) => {
    const parsed = LoginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid login payload', parsed.error.flatten());
    }
    return service.login(parsed.data);
  });

  app.post('/api/auth/demo-login', {
    schema: { tags: ['Identity'], summary: 'One-click persona login for seeded demo accounts' }
  }, async (request) => {
    const parsed = DemoLoginSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid demo login payload', parsed.error.flatten());
    }
    return service.demoLogin(parsed.data.tenantSlug, parsed.data.email);
  });

  app.post('/api/auth/register', {
    schema: { tags: ['Identity'], summary: 'Register a new user in a tenant' }
  }, async (request, reply) => {
    const parsed = RegisterRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid registration payload', parsed.error.flatten());
    }
    const result = await service.register(parsed.data);
    return reply.code(201).send(result);
  });

  app.get(
    '/api/auth/me',
    {
      preHandler: [authenticate],
      schema: { tags: ['Identity'], summary: 'Return authenticated user context' }
    },
    async (request) => ({ user: request.authUser! })
  );
}
