import type { AuthResponse, AuthUser, DemoAccount, LoginRequest, RegisterRequest } from '@slotforge/contracts';
import { appendAuditLog, withTenantTransaction, type DbPool } from '../../../shared/db.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../../shared/errors.js';
import { hashPassword, signJwt, verifyPassword } from '../domain/auth.js';
import { IdentityRepository } from '../infrastructure/identity-repository.js';

export class IdentityService {
  private readonly repo: IdentityRepository;

  constructor(
    private readonly pool: DbPool,
    private readonly jwtSecret: string
  ) {
    this.repo = new IdentityRepository(pool);
  }

  async listDemoAccounts(): Promise<DemoAccount[]> {
    const tenants = await this.repo.listTenants();
    const accounts: DemoAccount[] = [];
    for (const tenant of tenants) {
      const users = await withTenantTransaction(this.pool, tenant.id, (tx) =>
        this.repo.listUsersInTenant(tx)
      );
      for (const user of users) {
        accounts.push({
          tenantSlug: tenant.slug,
          tenantName: tenant.name,
          email: user.email,
          fullName: user.fullName,
          role: user.role
        });
      }
    }
    return accounts;
  }

  async login(input: LoginRequest): Promise<AuthResponse> {
    const tenant = await this.repo.findTenantBySlug(input.tenantSlug);
    if (!tenant) {
      throw new UnauthorizedError('Invalid tenant or credentials');
    }

    const user = await withTenantTransaction(this.pool, tenant.id, (tx) =>
      this.repo.findUserByEmail(tx, input.email)
    );
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new UnauthorizedError('Invalid tenant or credentials');
    }

    return this.buildAuthResponse(tenant, user);
  }

  async demoLogin(tenantSlug: string, email: string): Promise<AuthResponse> {
    const tenant = await this.repo.findTenantBySlug(tenantSlug);
    if (!tenant) {
      throw new NotFoundError(`Tenant '${tenantSlug}' not found`);
    }
    const user = await withTenantTransaction(this.pool, tenant.id, (tx) =>
      this.repo.findUserByEmail(tx, email)
    );
    if (!user) {
      throw new NotFoundError(`Demo account '${email}' not found in tenant '${tenantSlug}'`);
    }
    return this.buildAuthResponse(tenant, user);
  }

  async register(input: RegisterRequest): Promise<AuthResponse> {
    const tenant = await this.repo.findTenantBySlug(input.tenantSlug);
    if (!tenant) {
      throw new NotFoundError(`Tenant '${input.tenantSlug}' not found`);
    }

    const passwordHash = hashPassword(input.password);
    try {
      const user = await withTenantTransaction(this.pool, tenant.id, async (tx) => {
        const created = await this.repo.createUser(tx, {
          tenantId: tenant.id,
          email: input.email,
          fullName: input.fullName,
          role: 'CUSTOMER',
          passwordHash
        });
        await appendAuditLog(tx, {
          tenantId: tenant.id,
          actorId: created.id,
          actorRole: created.role,
          action: 'USER_REGISTERED',
          entityType: 'user',
          entityId: created.id,
          metadata: { email: created.email, role: created.role }
        });
        return created;
      });
      return this.buildAuthResponse(tenant, user);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictError('A user with this email already exists in this tenant', 'EMAIL_TAKEN');
      }
      throw err;
    }
  }

  private buildAuthResponse(
    tenant: { id: string; slug: string; name: string },
    user: { id: string; email: string; fullName: string; role: AuthUser['role'] }
  ): AuthResponse {
    const authUser: AuthUser = {
      id: user.id,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      email: user.email,
      fullName: user.fullName,
      role: user.role
    };
    const token = signJwt(
      {
        sub: authUser.id,
        tenantId: authUser.tenantId,
        tenantSlug: authUser.tenantSlug,
        tenantName: authUser.tenantName,
        email: authUser.email,
        fullName: authUser.fullName,
        role: authUser.role
      },
      this.jwtSecret
    );
    return { token, user: authUser };
  }
}
