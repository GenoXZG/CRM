import { randomBytes } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { configuration } from './config';

export function securityHeaders(request: Request, response: Response, next: NextFunction) {
  const nonce = randomBytes(18).toString('base64');
  response.locals.cspNonce = nonce;
  const detail = /^\/detalle_ticket\/\d+\/?$/.test(request.path);
  const mutation = /^\/tickets\/(?:actualizar_comentarios|actualizar_maps|asignar_tecnico|(?:finalizar|reabrir)\/\d+|\d+\/subir-fotos)\/?$/.test(request.path);
  const ticketFrame = request.get('sec-fetch-dest') === 'iframe' && request.get('sec-fetch-site') === 'same-origin' &&
    ((detail && (request.method === 'GET' || request.method === 'HEAD')) || (mutation && request.method === 'POST'));
  response.set({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': ticketFrame ? 'SAMEORIGIN' : 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()',
  });
  if (configuration.deployment === 'public' && request.secure)
    response.set('Strict-Transport-Security', 'max-age=31536000');

  const policy = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    "script-src-attr 'none'",
    `style-src 'self' 'nonce-${nonce}' https://cdn.jsdelivr.net https://cdn.lineicons.com https://fonts.googleapis.com`,
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' data: blob: ${configuration.maps.tileOrigin}`,
    "font-src 'self' https://cdn.jsdelivr.net https://cdn.lineicons.com https://fonts.gstatic.com",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-src 'self'",
    ticketFrame ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
  response.set(configuration.cspMode === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only', policy);
  next();
}
