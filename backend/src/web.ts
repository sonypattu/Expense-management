import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';

/**
 * Serves the built Angular app from the same server as the API, so a deployment is one service on
 * one origin: no CORS, and the refresh-token cookie stays first-party (SameSite=Strict).
 * Hashed bundles are cached for a year; index.html is never cached, so a new deploy shows at once.
 * Any other GET that wants HTML gets index.html, so deep links like /claims/123 work.
 */
export function serveWeb(app: Express, dir: string) {
  const index = path.join(dir, 'index.html');
  if (!fs.existsSync(index)) throw new Error(`WEB_DIR is set but ${index} does not exist; build the frontend first`);

  app.use(
    express.static(dir, {
      index: false,
      setHeaders: (res, file) => {
        const hashed = /-[A-Z0-9]{8,}\.(js|css)$/i.test(file) || /\/media\//.test(file) || /\.woff2?$/.test(file);
        res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );
  app.get(/^(?!\/api\/).*/, (req: Request, res: Response, next: NextFunction) => {
    if (!req.accepts('html') || path.extname(req.path)) return next(); // missing files stay 404
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
}

/** Security headers for the web app: only our own scripts; blob: for receipt previews; no framing. */
export const WEB_CSP = {
  useDefaults: false,
  directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    // Angular adds component styles as <style> tags
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:'],
    fontSrc: ["'self'", 'data:'],
    connectSrc: ["'self'"],
    frameSrc: ["'self'", 'blob:'],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
  },
};
