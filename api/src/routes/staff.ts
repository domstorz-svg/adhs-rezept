// Cockpit-Routen, nach Bereich aufgeteilt (routes/staff/). Die Rechte stehen pro Route; test/roles.test.ts prüft sie alle.
import type { FastifyInstance } from 'fastify';
import { requireStaff } from '../staffAuth.js';
import { authRoutes } from './staff/auth.js';
import { orderRoutes } from './staff/orders.js';
import { shippingRoutes } from './staff/shipping.js';
import { careRoutes } from './staff/care.js';
import { reportRoutes } from './staff/reports.js';
import { adminRoutes } from './staff/admin.js';

export { hashPassword, newActivationCode, normCode, roleLabel } from './staff/common.js';

export async function staffRoutes(app: FastifyInstance) {
  await authRoutes(app);
  // Ab hier: angemeldet mit 2FA.
  app.register(async (r) => {
    r.addHook('preHandler', requireStaff);
    await orderRoutes(r);
    await shippingRoutes(r);
    await careRoutes(r);
    await reportRoutes(r);
    await adminRoutes(r);
  });
}
