import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { openGlobalDatabase } from './src/server/db/globalDb';
import { VenueRoomManager } from './src/server/durable/VenueRoom';
import { createApiApp } from './src/server/createApp';
import { attachVenueWebSocketServer } from './src/server/wsServer';

const PORT = Number(process.env.PORT ?? 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const globalDb = openGlobalDatabase();
  const roomManager = new VenueRoomManager();
  const app = createApiApp({ globalDb, roomManager });

  if (!IS_PRODUCTION) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/parties/')) {
        next();
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`WePlay server listening on http://0.0.0.0:${PORT}`);
  });

  const wss = attachVenueWebSocketServer(server, { globalDb, roomManager });

  const shutdown = () => {
    wss.close();
    server.close(() => {
      roomManager.closeAll();
      globalDb.close();
      process.exit(0);
    });
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start WePlay server:', err);
  process.exit(1);
});
