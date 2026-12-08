export { IdentityService } from './application/identity-service.js';
export { createAuthGuard, requireRoles, registerIdentityRoutes } from './http/identity-routes.js';
export { hashPassword, verifyPassword, signJwt, verifyJwt, hasAllowedRole } from './domain/auth.js';
