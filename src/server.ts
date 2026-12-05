import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { seedDatabase } from './data/seed.js';
import { store } from './data/store.js';
import { AssetType, ReportStatus, ReportType } from './domain/enums.js';
import { attachSession } from './middleware/auth.js';
import { accountRouter } from './routes/account.js';
import {
  adminRouter,
  filesRouter,
  notificationsRouter,
  reviewRouter,
} from './routes/adminAndOthers.js';
import { claimsRouter } from './routes/claims.js';
import { reportsRouter } from './routes/reports.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

async function main() {
  await seedDatabase();

  const app = express();
  app.set('trust proxy', true);
  app.set('view engine', 'ejs');
  app.set('views', path.resolve(process.cwd(), 'views'));

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use(cookieParser());
  app.use(express.static(path.resolve(process.cwd(), 'public')));
  app.use(attachSession);

  // Public Home page (Rule 1: Home, Login, Register, Forgot password are public)
  app.get('/', (req, res) => {
    const reports = Array.from(store.reports.values()).filter(
      (r) => r.status !== ReportStatus.Hidden,
    );
    const stats = {
      activeReports: reports.filter((r) => r.status === ReportStatus.Active).length,
      physicalCount: reports.filter((r) => r.assetType === AssetType.Physical).length,
      digitalCount: reports.filter((r) => r.assetType === AssetType.Digital).length,
      recoveredCount: reports.filter((r) => r.status === ReportStatus.Recovered).length,
      lostCount: reports.filter((r) => r.type === ReportType.Lost).length,
      foundCount: reports.filter((r) => r.type === ReportType.Found).length,
    };
    res.render('home', {
      title: 'ReFind — Lost & Found for Physical and Digital Assets',
      stats,
    });
  });

  app.use('/account', accountRouter);
  app.use('/reports', reportsRouter);
  app.use('/claims', claimsRouter);
  app.use('/review', reviewRouter);
  app.use('/notifications', notificationsRouter);
  app.use('/admin', adminRouter);
  app.use('/files', filesRouter);

  app.use((req, res) => {
    res.status(404).render('error', {
      title: 'Page Not Found',
      statusCode: 404,
      message: `The requested path "${req.path}" was not found.`,
    });
  });

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[ReFind Error]', err);
    const status = err?.code === 'LIMIT_FILE_SIZE' ? 400 : 500;
    const message =
      err?.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds maximum allowed size.'
        : err?.message || 'An unexpected server error occurred.';
    res.status(status).render('error', {
      title: 'Request Error',
      statusCode: status,
      message,
    });
  });

  app.listen(PORT, HOST, () => {
    console.log(`ReFind server listening on http://${HOST}:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start ReFind server:', err);
  process.exit(1);
});
