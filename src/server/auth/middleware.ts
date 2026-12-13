import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import { ERROR_CODES } from '../../shared/constants';
import type { AdminUser } from '../../shared/types';
import { ADMIN_COOKIE_NAME, verifyAdminJwt } from './crypto';

export interface AuthenticatedRequest extends Request {
  admin?: AdminUser;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function verifyCsrfOrigin(req: Request): boolean {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return true;
  }
  if (req.header('x-requested-with') === 'WePlay') {
    return true;
  }
  const origin = req.header('origin');
  if (!origin) {
    return false;
  }
  try {
    const originHost = new URL(origin).host;
    const expectedHost = (req.header('x-forwarded-host') || req.header('host') || '').split(',')[0].trim();
    return Boolean(expectedHost) && originHost === expectedHost;
  } catch {
    return false;
  }
}

export function createRequireAdminAuth(db: Database.Database) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const authHeader = req.header('authorization');
    let token: string | null = null;
    let usedCookie = false;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (req.cookies && typeof req.cookies[ADMIN_COOKIE_NAME] === 'string') {
      token = req.cookies[ADMIN_COOKIE_NAME];
      usedCookie = true;
    }

    if (!token) {
      res.status(401).json({
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'Admin authentication required.',
        },
      });
      return;
    }

    if (usedCookie && !verifyCsrfOrigin(req)) {
      res.status(403).json({
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'Cross-site request verification failed.',
        },
      });
      return;
    }

    const payload = verifyAdminJwt(token);
    if (!payload) {
      res.status(401).json({
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'Invalid or expired admin session.',
        },
      });
      return;
    }

    const row = db
      .prepare(
        `SELECT a.id, a.venue_id, v.slug as venue_slug, a.email, a.role, a.created_at
         FROM admins a
         JOIN venues v ON v.id = a.venue_id
         WHERE a.id = ? AND a.venue_id = ?`
      )
      .get(payload.sub, payload.venueId) as
      | {
          id: string;
          venue_id: string;
          venue_slug: string;
          email: string;
          role: AdminUser['role'];
          created_at: number;
        }
      | undefined;

    if (!row) {
      res.status(401).json({
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: 'Admin account not found.',
        },
      });
      return;
    }

    req.admin = {
      id: row.id,
      venueId: row.venue_id,
      venueSlug: row.venue_slug,
      email: row.email,
      role: row.role,
      createdAt: row.created_at,
    };

    next();
  };
}
