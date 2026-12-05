import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { SessionRecord, store } from '../data/store.js';
import { ApplicationUser } from '../domain/entities.js';
import { UserRole } from '../domain/enums.js';
import { notificationService } from '../services/implementations.js';

export interface AuthenticatedRequest extends Request {
  currentUser?: ApplicationUser;
  sessionRecord?: SessionRecord;
}

export function isHttpsRequest(req: Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

export function setCookieOptions(req: Request) {
  const https = isHttpsRequest(req);
  return {
    httpOnly: true,
    sameSite: (https ? 'none' : 'lax') as 'none' | 'lax',
    secure: https,
    path: '/',
  };
}

export function setFlash(req: Request, res: Response, type: 'success' | 'danger' | 'warning' | 'info', message: string) {
  res.cookie('refind_flash', JSON.stringify({ type, message }), {
    ...setCookieOptions(req),
    maxAge: 60_000,
  });
}

export async function attachSession(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  res.locals.currentPath = req.path;
  res.locals.currentUser = null;
  res.locals.unreadNotifications = 0;
  res.locals.UserRole = UserRole;

  // Read flash message if present
  const rawFlash = req.cookies?.refind_flash;
  if (rawFlash) {
    try {
      res.locals.flash = JSON.parse(rawFlash);
    } catch {
      res.locals.flash = null;
    }
    res.clearCookie('refind_flash', setCookieOptions(req));
  } else {
    res.locals.flash = null;
  }

  const sid = req.cookies?.refind_sid;
  if (sid && store.sessions.has(sid)) {
    const session = store.sessions.get(sid)!;
    const user = store.users.get(session.userId);
    if (user && user.isActive) {
      req.sessionRecord = session;
      req.currentUser = user;
      res.locals.currentUser = user;
      res.locals.csrfToken = session.csrfToken;
      res.locals.unreadNotifications = await notificationService.getUnreadCount(user.id);
      return next();
    }
  }

  // Anonymous CSRF token via cookie
  let anonCsrf = req.cookies?.refind_csrf;
  if (!anonCsrf) {
    anonCsrf = crypto.randomBytes(24).toString('hex');
    res.cookie('refind_csrf', anonCsrf, setCookieOptions(req));
  }
  res.locals.csrfToken = anonCsrf;
  next();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    const returnUrl = encodeURIComponent(req.originalUrl || '/reports');
    return res.redirect(`/account/login?returnUrl=${returnUrl}`);
  }
  next();
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.currentUser) {
      return res.redirect(`/account/login?returnUrl=${encodeURIComponent(req.originalUrl)}`);
    }
    if (!roles.includes(req.currentUser.role)) {
      return res.status(403).render('error', {
        title: 'Access Denied',
        statusCode: 403,
        message: 'You do not have permission to access this resource.',
      });
    }
    next();
  };
}

export function verifyCsrf(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const expected = req.sessionRecord?.csrfToken || req.cookies?.refind_csrf;
  const submitted = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
  if (!expected || !submitted || submitted !== expected) {
    return res.status(403).render('error', {
      title: 'Invalid Anti-Forgery Token',
      statusCode: 403,
      message: 'Your form session expired or could not be verified. Please go back, refresh the page, and try again.',
    });
  }
  next();
}

export function createSessionForUser(req: Request, res: Response, user: ApplicationUser): SessionRecord {
  const session: SessionRecord = {
    id: crypto.randomUUID(),
    userId: user.id,
    csrfToken: crypto.randomBytes(24).toString('hex'),
    createdAt: new Date().toISOString(),
  };
  store.sessions.set(session.id, session);
  res.cookie('refind_sid', session.id, {
    ...setCookieOptions(req),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return session;
}
