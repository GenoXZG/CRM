import { showRecovery, showReset, sendRecovery, completeRecovery } from './controllers/password-recovery-controller';
import express from 'express';
import { csrfProtection, validateRequestOrigin } from './csrf';
import { securityHeaders } from './http-security';
import { BusinessError } from './domain/business-error';
import { BlockList, isIP } from 'node:net';
import path from 'node:path';
import { configuration, rootDirectory } from './config';
import { database } from './infrastructure/database/connection';
import routes from './routes';
import { authMiddleware, login, logout, showVerification, verifyLogin, cancelLogin } from './auth';
import userAdminRoutes from './user-admin';

export function createApplication() {
  const app = express();
  const { trustedProxyIp } = configuration;
  if (trustedProxyIp) {
    const proxy = new BlockList();
    proxy.addAddress(trustedProxyIp, isIP(trustedProxyIp) === 4 ? 'ipv4' : 'ipv6');
    app.set('trust proxy', (address: string, hop: number) =>
      hop === 0 && proxy.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6'));
  }
  app.disable('x-powered-by');
  app.set('case sensitive routing', true);
  app.locals.mapTiles = configuration.maps;
  app.set('view engine', 'ejs');
  app.set('views', path.join(rootDirectory, 'views'));
  app.use(securityHeaders);
  app.use(validateRequestOrigin);
  app.use(express.json({ limit: '256kb' }));
  const formOptions = { extended: true, limit: '64kb', parameterLimit: 256, depth: 8 };
  app.use(express.urlencoded(formOptions));
  app.use(csrfProtection);
  // The three paths expose the same mechanism with the applicable cookie paths.
  app.get(['/csrf-token', '/login/csrf-token', '/login/recuperar/csrf-token'], (_request, response) =>
    response.set('Cache-Control', 'no-store').json({ token: response.locals.csrfToken }));
  app.use(authMiddleware);
  app.get('/login', (_request, response) => response.render('login', { error: null }));
  app.post('/login', login);
  app.get('/login/recuperar', showRecovery);
  app.post('/login/recuperar', sendRecovery);
  app.get('/login/recuperar/restablecer', showReset);
  app.post('/login/recuperar/restablecer', completeRecovery);
  app.get('/login/verificar', showVerification);
  app.post('/login/verificar', verifyLogin);
  app.post('/login/cancelar', cancelLogin);
  app.post('/logout', logout);
  for (const directory of ['assets', 'css', 'js', 'img'])
    app.use('/' + directory, express.static(path.join(rootDirectory, 'public', directory), { index: false }));
  app.use('/bootstrap', express.static(path.join(rootDirectory, 'node_modules/bootstrap/dist')));
  app.use('/leaflet', express.static(path.join(rootDirectory, 'node_modules/leaflet/dist')));
  app.get('/health', async (_request, response) => {
    try {
      await database.authenticate();
      response.json({ status: 'ok' });
    } catch {
      response.status(503).json({ status: 'unavailable' });
    }
  });
  app.use('/usuarios', userAdminRoutes);
  app.use('/', routes);
  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    if (response.headersSent) return _next(error);
    if (response.destroyed) return;
    if (error instanceof BusinessError)
      return response.status(error.status).json({ error: error.message });
    if (error && typeof error === 'object' && 'status' in error &&
        (error.status === 400 || error.status === 413 || error.status === 415))
      return response.status(error.status).json({ error: error.status === 413 ? 'La petición excede el tamaño permitido.' : 'Cuerpo de petición inválido.' });
    console.error('Request failed:', error instanceof Error ? error.name : 'unknown');
    response.status(500).json({ success: false, error: 'Error interno del servidor' });
  });
  return app;
}
