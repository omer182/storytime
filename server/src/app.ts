import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import cors from 'cors';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';

import logger from './logger';
import swaggerSpec from './swagger';
import healthRoutes from './routes/health';
import figureRoutes from './routes/figures';
import storyRoutes from './routes/stories';



const app = express();

app.use(cors());
app.use(express.json());
app.use(
  pinoHttp({
    logger,
    // health checks would otherwise spam the log on every Docker/Portainer healthcheck poll
    autoLogging: { ignore: (req) => req.url === '/api/health' },
    // pino-http's default req/res serializers dump full headers on every line - too noisy
    // for routine monitoring, so cut each down to what's actually useful to see
    serializers: {
      req: (req) => ({ method: req.method, url: req.url }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  })
);

app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.use('/api', healthRoutes);
app.use('/api', figureRoutes);
app.use('/api', storyRoutes);

// serve the frontend as static files so the whole app is one process/port
const UI_DIR = path.join(__dirname, '..', '..', 'ui');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

// Cloudflare tells browsers to keep .js, .css and pictures for hours, so after a deploy a phone
// could run the new page with the old code and styles. The page itself is never kept, and it asks
// for each file by an address that changes with the release (app.ts passes it on to the pictures).
function renderIndex(): string {
  const files = ['styles.css', 'app.js'].filter((file) => fs.existsSync(path.join(UI_DIR, file)));
  const hash = crypto.createHash('sha256').update(pkg.version as string);
  files.forEach((file) => hash.update(fs.readFileSync(path.join(UI_DIR, file))));
  const release = hash.digest('hex').slice(0, 10);
  return fs
    .readFileSync(path.join(UI_DIR, 'index.html'), 'utf8')
    .replace('href="styles.css"', `href="styles.css?v=${release}"`)
    .replace('src="app.js"', `src="app.js?v=${release}"`);
}

app.get(['/', '/index.html'], (_req, res) => {
  res.set('Cache-Control', 'no-store').type('html').send(renderIndex());
});
app.use(express.static(UI_DIR, { index: false }));

export default app;
