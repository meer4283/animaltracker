const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const env = require('./config/env');
const { jsonReplacer, prisma } = require('./lib/prisma');
const { authenticate, loadAnimal } = require('./middleware/auth');
const { notFoundHandler, errorHandler } = require('./middleware/error');
const { UPLOAD_ROOT } = require('./middleware/upload');

const app = express();
app.set('trust proxy', 1);
app.set('json replacer', jsonReplacer);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors());
app.use(compression());
app.use(express.json({ limit: '1mb' }));
if (env.NODE_ENV !== 'test') app.use(morgan('dev'));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));

// Uploaded animal photos. File names are random, so URLs are unguessable.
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
app.use('/api/auth', require('./modules/auth.routes'));

// ---- Authenticated ----
app.use('/api', authenticate);
app.use('/api/animals', require('./modules/animals.routes'));
app.use('/api/animals/:animalId/weights', loadAnimal, require('./modules/weights.routes'));
app.use('/api/animals/:animalId/health', loadAnimal, require('./modules/health.routes'));
app.use('/api/animals/:animalId/reproduction', loadAnimal, require('./modules/reproduction.routes'));
app.use('/api/animals/:animalId/medications', loadAnimal, require('./modules/medications.routes'));
app.use('/api/animals/:animalId/photos', loadAnimal, require('./modules/photos.routes'));
app.use('/api/ai', require('./modules/ai.routes'));
app.use('/api', require('./modules/alerts.routes'));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
