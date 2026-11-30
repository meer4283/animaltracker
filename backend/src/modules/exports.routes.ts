/**
 * Public download endpoint for signed export links (see POST
 * /api/farm/expenses/export-link). Mounted outside /api auth: the short-lived
 * signed token is the credential. Access is re-checked at download time.
 */
import express from 'express';
import jwt from 'jsonwebtoken';
import env from '../config/env';
import { prisma } from '../lib/prisma';
import { ah, badRequest, forbidden } from '../lib/errors';
import { can, roleFor } from '../services/access';
import { buildExpenseWorkbook, monthRange, XLSX_MIME } from '../services/expenseExport';

const router = express.Router();

type ExportToken = jwt.JwtPayload & { typ: 'xlsx'; ownerId: number; month: string };

router.get(
  '/expenses/:token',
  ah(async (req, res) => {
    let payload: ExportToken;
    try {
      payload = jwt.verify(String(req.params.token), env.JWT_ACCESS_SECRET, { audience: 'animal-tracker-export' }) as ExportToken;
    } catch {
      throw badRequest('This download link has expired. Export again from the app.');
    }
    if (payload.typ !== 'xlsx' || !/^\d{4}-\d{2}$/.test(payload.month)) throw badRequest('Invalid download link');
    const user = await prisma.user.findUnique({ where: { id: Number(payload.sub) }, select: { id: true, role: true, isActive: true } });
    if (!user?.isActive || !can(await roleFor(user, payload.ownerId), 'view')) throw forbidden('You no longer have access to this farm');
    const file = await buildExpenseWorkbook(payload.ownerId, monthRange(payload.month));
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  }),
);

export default router;
