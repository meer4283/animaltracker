import path from 'path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import env from './config/env';
import { jsonReplacer, prisma } from './lib/prisma';
import { authenticate, loadAnimal } from './middleware/auth';
import { notFoundHandler, errorHandler } from './middleware/error';
import { UPLOAD_ROOT } from './middleware/upload';
import authRoutes from './modules/auth.routes';
import animalsRoutes from './modules/animals.routes';
import weightsRoutes from './modules/weights.routes';
import healthRoutes from './modules/health.routes';
import reproductionRoutes from './modules/reproduction.routes';
import medicationsRoutes from './modules/medications.routes';
import photosRoutes from './modules/photos.routes';
import aiRoutes from './modules/ai.routes';
import teamRoutes from './modules/team.routes';
import weatherRoutes from './modules/weather.routes';
import farmRoutes from './modules/farm.routes';
import recurringRoutes from './modules/recurring.routes';
import flocksRoutes from './modules/flocks.routes';
import knowledgeRoutes from './modules/knowledge.routes';
import adminRoutes from './modules/admin.routes';
import alertsRoutes from './modules/alerts.routes';
import exportsRoutes from './modules/exports.routes';
import accountPageRoutes from './modules/accountPage.routes';

const app = express();
app.set('trust proxy', 1);
app.set('json replacer', jsonReplacer);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '1mb' }));
if (env.NODE_ENV !== 'test') app.use(morgan('dev'));
// Looser outside production so local test runs don't trip it.
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: env.NODE_ENV === 'production' ? 300 : 3000, standardHeaders: 'draft-7', legacyHeaders: false }));

// Uploaded animal photos. File names are random, so URLs are unguessable.
// Knowledge-base documents are private to their farm: never served as files.
app.use('/uploads/knowledge', (_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'File not found' } }));
app.use('/uploads', express.static(path.resolve(UPLOAD_ROOT), { maxAge: '7d', fallthrough: false }));

app.get('/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', db: 'up', time: new Date() });
  } catch {
    res.status(503).json({ status: 'degraded', db: 'down' });
  }
});

// ---- Public ----
app.use('/exports', exportsRoutes); // signed, short-lived download links
app.use('/account/delete', accountPageRoutes); // web page to delete an account (Play Store)
app.use('/api/auth', authRoutes);

// ---- Authenticated ----
app.use('/api', authenticate);
app.use('/api/animals', animalsRoutes);
app.use('/api/animals/:animalId/weights', loadAnimal, weightsRoutes);
app.use('/api/animals/:animalId/health', loadAnimal, healthRoutes);
app.use('/api/animals/:animalId/reproduction', loadAnimal, reproductionRoutes);
app.use('/api/animals/:animalId/medications', loadAnimal, medicationsRoutes);
app.use('/api/animals/:animalId/photos', loadAnimal, photosRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/team', teamRoutes);
app.use('/api/weather', weatherRoutes);
app.use('/api/farm/recurring', recurringRoutes);
app.use('/api/farm', farmRoutes);
app.use('/api/flocks', flocksRoutes);
app.use('/api/knowledge', knowledgeRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', alertsRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
