import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { UPLOADS_DIR } from './common/uploads.js';

/** Everything main.ts sets up on the HTTP app, shared with the e2e tests. */
export function configureApp(app: NestExpressApplication) {
  app.setGlobalPrefix('api');
  // Behind a reverse proxy, set TRUST_PROXY (e.g. "1" or "loopback") so rate
  // limits see the client's IP instead of the proxy's.
  if (process.env.TRUST_PROXY) {
    const value = process.env.TRUST_PROXY;
    app.set('trust proxy', /^\d+$/.test(value) ? Number(value) : value);
  }
  app.use(
    helmet({
      // Uploaded images are loaded by the SPA, which may live on another port/subdomain.
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(cookieParser());
  app.enableCors({
    origin: (process.env.CORS_ORIGIN ?? 'http://localhost:4200').split(','),
    credentials: true,
  });
  app.useStaticAssets(UPLOADS_DIR, {
    prefix: '/uploads/',
    maxAge: '7d',
    // Belt and braces: even if a non-image slipped in, it could not run script.
    setHeaders: (res) => {
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });
  app.enableShutdownHooks();
  return app;
}
