import type { Role } from '@slotforge/contracts';
import type { DbClient, DbPool } from '../../../shared/db.js';

export interface TenantRecord {
  id: string;
  slug: string;
  name: string;
  timezone: string;
}

export interface UserRecord {
  id: string;
  tenantId: string;
  email: string;
  fullName: string;
  role: Role;
  passwordHash: string;
}

export class IdentityRepository {
  constructor(private readonly pool: DbPool) {}

  async findTenantBySlug(slug: string): Promise<TenantRecord | null> {
    const res = await this.pool.query<{ id: string; slug: string; name: string; timezone: string }>(
      'SELECT id, slug, name, timezone FROM tenants WHERE slug = $1',
      [slug]
    );
    return res.rows[0] ?? null;
  }

  async listTenants(): Promise<TenantRecord[]> {
    const res = await this.pool.query<{ id: string; slug: string; name: string; timezone: string }>(
      'SELECT id, slug, name, timezone FROM tenants ORDER BY slug ASC'
    );
    return res.rows;
  }

  async findUserByEmail(client: DbClient, email: string): Promise<UserRecord | null> {
    const res = await client.query<{
      id: string;
      tenant_id: string;
      email: string;
      full_name: string;
      role: Role;
      password_hash: string;
    }>(
      `SELECT id, tenant_id, email, full_name, role, password_hash
       FROM users
       WHERE lower(email) = lower($1)`,
      [email]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      passwordHash: row.password_hash
    };
  }

  async listUsersInTenant(client: DbClient): Promise<Omit<UserRecord, 'passwordHash'>[]> {
    const res = await client.query<{
      id: string;
      tenant_id: string;
      email: string;
      full_name: string;
      role: Role;
    }>(
      `SELECT id, tenant_id, email, full_name, role
       FROM users
       ORDER BY CASE role WHEN 'OWNER' THEN 1 WHEN 'STAFF' THEN 2 ELSE 3 END, email ASC`
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      email: r.email,
      fullName: r.full_name,
      role: r.role
    }));
  }

  async createUser(
    client: DbClient,
    input: { tenantId: string; email: string; fullName: string; role: Role; passwordHash: string }
  ): Promise<UserRecord> {
    const res = await client.query<{
      id: string;
      tenant_id: string;
      email: string;
      full_name: string;
      role: Role;
      password_hash: string;
    }>(
      `INSERT INTO users (tenant_id, email, full_name, role, password_hash)
       VALUES ($1, lower($2), $3, $4, $5)
       RETURNING id, tenant_id, email, full_name, role, password_hash`,
      [input.tenantId, input.email, input.fullName, input.role, input.passwordHash]
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      passwordHash: row.password_hash
    };
  }
}
