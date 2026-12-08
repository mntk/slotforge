import { randomBytes, scryptSync } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;

export const DEMO_PASSWORD = 'Password123!';

export const SEED_IDS = {
  tenants: {
    nordicClinic: '11111111-1111-4111-8111-111111111111',
    studioZadar: '22222222-2222-4222-8222-222222222222'
  },
  users: {
    nordicOwner: '11111111-aaaa-4111-8111-111111111101',
    nordicStaff: '11111111-aaaa-4111-8111-111111111102',
    nordicCustomer: '11111111-aaaa-4111-8111-111111111103',
    zadarOwner: '22222222-bbbb-4222-8222-222222222201',
    zadarCustomer: '22222222-bbbb-4222-8222-222222222202'
  },
  resources: {
    nordicMri: '11111111-cccc-4111-8111-111111111101',
    nordicConsult: '11111111-cccc-4111-8111-111111111102',
    zadarStudioA: '22222222-dddd-4222-8222-222222222201',
    zadarMastering: '22222222-dddd-4222-8222-222222222202'
  }
} as const;

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export async function runSeed(adminDatabaseUrl?: string): Promise<void> {
  const connectionString =
    adminDatabaseUrl ??
    process.env.DATABASE_ADMIN_URL ??
    'postgres://slotforge_admin:slotforge_admin_dev@127.0.0.1:5433/slotforge';

  const client = new Client({ connectionString });
  await client.connect();

  try {
    const pwHash = hashPassword(DEMO_PASSWORD);

    await client.query('BEGIN');

    // Tenants
    await client.query(
      `INSERT INTO tenants (id, slug, name, timezone) VALUES
        ($1, 'nordic-clinic', 'Nordic Clinic', 'Europe/Stockholm'),
        ($2, 'studio-zadar', 'Studio Zadar', 'Europe/Zagreb')
       ON CONFLICT (id) DO NOTHING`,
      [SEED_IDS.tenants.nordicClinic, SEED_IDS.tenants.studioZadar]
    );

    // Tenant settings
    await client.query(
      `INSERT INTO tenant_settings (tenant_id, simulate_notification_outage) VALUES
        ($1, false),
        ($2, false)
       ON CONFLICT (tenant_id) DO NOTHING`,
      [SEED_IDS.tenants.nordicClinic, SEED_IDS.tenants.studioZadar]
    );

    // Users (superuser/admin role bypasses RLS only during seed)
    const users = [
      [SEED_IDS.users.nordicOwner, SEED_IDS.tenants.nordicClinic, 'owner@nordic.demo', 'Astrid Lindqvist', 'OWNER'],
      [SEED_IDS.users.nordicStaff, SEED_IDS.tenants.nordicClinic, 'staff@nordic.demo', 'Henrik Holm', 'STAFF'],
      [SEED_IDS.users.nordicCustomer, SEED_IDS.tenants.nordicClinic, 'patient@nordic.demo', 'Maja Berg', 'CUSTOMER'],
      [SEED_IDS.users.zadarOwner, SEED_IDS.tenants.studioZadar, 'owner@zadar.demo', 'Luka Kovačić', 'OWNER'],
      [SEED_IDS.users.zadarCustomer, SEED_IDS.tenants.studioZadar, 'client@zadar.demo', 'Ivana Horvat', 'CUSTOMER']
    ];

    for (const [id, tenantId, email, fullName, role] of users) {
      await client.query(
        `INSERT INTO users (id, tenant_id, email, full_name, role, password_hash)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, email) DO NOTHING`,
        [id, tenantId, email, fullName, role, pwHash]
      );
    }

    // Resources
    const resources = [
      [SEED_IDS.resources.nordicMri, SEED_IDS.tenants.nordicClinic, 'MRI Suite 01', 'Diagnostics', 18000, 'EUR', 7, 21],
      [SEED_IDS.resources.nordicConsult, SEED_IDS.tenants.nordicClinic, 'Cardiology Consult Room', 'Consultation', 9500, 'EUR', 8, 19],
      [SEED_IDS.resources.zadarStudioA, SEED_IDS.tenants.studioZadar, 'Live Recording Room A', 'Audio Studio', 12000, 'EUR', 9, 23],
      [SEED_IDS.resources.zadarMastering, SEED_IDS.tenants.studioZadar, 'Dolby Atmos Mastering Bay', 'Mastering', 15000, 'EUR', 9, 22]
    ];

    for (const [id, tenantId, name, category, rate, currency, openHour, closeHour] of resources) {
      await client.query(
        `INSERT INTO resources (id, tenant_id, name, category, hourly_rate_cents, currency, open_hour, close_hour)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [id, tenantId, name, category, rate, currency, openHour, closeHour]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  runSeed()
    .then(() => {
      console.log('Seeded SlotForge demo tenants (nordic-clinic, studio-zadar). Demo password: Password123!');
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
