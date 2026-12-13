import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { ConnectionRole } from '../shared/types';
import { ADMIN_COOKIE_NAME, verifyAdminJwt, verifyGuestJwt } from './auth/crypto';
import type { GlobalDbHandle } from './db/globalDb';
import type { VenueRoomManager } from './durable/VenueRoom';

const WS_ROOM_PATH = /^\/parties\/venue-room\/([a-z0-9][a-z0-9-]{0,62})$/;

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) {
    return result;
  }
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function rejectUpgrade(socket: Duplex, statusCode: number, message: string): void {
  socket.write(
    `HTTP/1.1 ${statusCode} ${message}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${message}`
  );
  socket.destroy();
}

export function attachVenueWebSocketServer(
  httpServer: http.Server,
  deps: { globalDb: GlobalDbHandle; roomManager: VenueRoomManager }
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const match = WS_ROOM_PATH.exec(parsedUrl.pathname);

    if (!match) {
      // Not a WePlay room WebSocket path; leave untouched for other handlers
      return;
    }

    const venueSlug = match[1];
    const venueRow = deps.globalDb.db
      .prepare('SELECT id, slug FROM venues WHERE slug = ?')
      .get(venueSlug) as { id: string; slug: string } | undefined;

    if (!venueRow) {
      rejectUpgrade(socket, 404, 'Venue Not Found');
      return;
    }

    const roleParam = (parsedUrl.searchParams.get('role') ?? 'screen') as ConnectionRole;
    if (!['guest', 'admin', 'host', 'screen'].includes(roleParam)) {
      rejectUpgrade(socket, 400, 'Invalid Role');
      return;
    }

    const room = deps.roomManager.getOrCreate(venueSlug);

    if (roleParam === 'guest') {
      const token = parsedUrl.searchParams.get('token');
      const payload = token ? verifyGuestJwt(token) : null;
      if (!payload || payload.venueSlug !== venueSlug) {
        rejectUpgrade(socket, 401, 'Unauthorized Guest Session');
        return;
      }
      const openSession = room.getOpenTableSessionById(payload.sub);
      if (!openSession || openSession.tableCode !== payload.tableCode) {
        rejectUpgrade(socket, 401, 'Table Session Closed');
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        room.attachConnection(ws, {
          role: 'guest',
          sessionId: openSession.id,
          tableCode: openSession.tableCode,
        });
      });
      return;
    }

    if (roleParam === 'admin' || roleParam === 'host') {
      const cookies = parseCookies(req.headers.cookie);
      const token = parsedUrl.searchParams.get('token') ?? cookies[ADMIN_COOKIE_NAME] ?? null;
      const payload = token ? verifyAdminJwt(token) : null;
      if (!payload || payload.venueSlug !== venueSlug) {
        rejectUpgrade(socket, 401, 'Unauthorized Admin Session');
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        room.attachConnection(ws, { role: roleParam });
      });
      return;
    }

    // Public read-only screen connection
    wss.handleUpgrade(req, socket, head, (ws) => {
      room.attachConnection(ws, { role: 'screen' });
    });
  });

  return wss;
}
