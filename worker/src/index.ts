import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { config, supabaseAdmin } from './config.js';
import {
  authenticateWorkerRequest,
  createVncTicket,
  verifyVncTicket,
  type AuthenticatedCaller,
} from './auth.js';
import {
  assertValidAccountId,
  closeAccountContext,
  getActiveAccountIds,
  openFacebookLoginBrowser,
  verifyFacebookAccountStatus,
} from './browserManager.js';
import { runMarketplaceUploadJob } from './marketplaceUploader.js';
import {
  processOutboundMessageQueue,
  startWorkerBackgroundLoops,
  syncFacebookInboxForAccount,
} from './inboxSync.js';

const app = express();
app.set('trust proxy', 1);

app.use((req, res, next) => {
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  next();
});

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) {
        cb(null, true);
        return;
      }
      if (config.allowedOrigins.length === 0 || config.allowedOrigins.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(new Error('Origin not allowed by worker CORS'));
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Worker-Token'],
    methods: ['GET', 'POST', 'OPTIONS'],
  })
);

app.use(express.json({ limit: '1mb' }));

function resolvePublicBaseUrl(req: express.Request): string {
  if (config.workerPublicUrl) return config.workerPublicUrl;
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || `127.0.0.1:${config.port}`;
  return `${proto}://${host}`;
}

async function assertAccountOwnership(
  accountId: string,
  caller: AuthenticatedCaller | undefined
): Promise<{ id: string; owner_id: string }> {
  assertValidAccountId(accountId);
  const db = caller?.db || supabaseAdmin;
  if (!db) throw new Error('Sesi autentikasi Supabase diperlukan.');

  const { data, error } = await db
    .from('social_accounts')
    .select('id, owner_id')
    .eq('id', accountId)
    .single();

  if (error || !data) throw new Error('Akun Facebook tidak ditemukan.');
  if (caller?.userId && data.owner_id !== caller.userId) {
    throw new Error('Anda tidak memiliki akses ke akun ini.');
  }
  return data;
}

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    supabaseReady: true,
    novncDirReady: fs.existsSync(config.novncWebDir),
    activeBrowsers: getActiveAccountIds().length,
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/accounts/:accountId/open-login', authenticateWorkerRequest, async (req, res) => {
  try {
    const caller = (req as express.Request & { caller?: AuthenticatedCaller }).caller;
    const acc = await assertAccountOwnership(String(req.params.accountId), caller);
    const loginStatus = await openFacebookLoginBrowser(acc.id);
    const ticket = createVncTicket(acc.owner_id);
    const baseUrl = resolvePublicBaseUrl(req);
    const wsPath = encodeURIComponent(`websockify?ticket=${ticket}`);
    const viewerUrl = `${baseUrl}/novnc/vnc.html?autoconnect=1&resize=scale&path=${wsPath}&ticket=${ticket}`;

    res.json({
      viewerUrl,
      ticket,
      ...loginStatus,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal membuka browser remote.';
    res.status(400).json({ error: msg });
  }
});

app.post('/api/accounts/:accountId/check-login', authenticateWorkerRequest, async (req, res) => {
  try {
    const caller = (req as express.Request & { caller?: AuthenticatedCaller }).caller;
    const acc = await assertAccountOwnership(String(req.params.accountId), caller);
    const status = await verifyFacebookAccountStatus(acc.id);
    res.json(status);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal mengecek status login.';
    res.status(400).json({ error: msg });
  }
});

app.post('/api/accounts/:accountId/close-browser', authenticateWorkerRequest, async (req, res) => {
  try {
    const caller = (req as express.Request & { caller?: AuthenticatedCaller }).caller;
    const acc = await assertAccountOwnership(String(req.params.accountId), caller);
    await closeAccountContext(acc.id);
    res.json({ closed: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menutup browser.';
    res.status(400).json({ error: msg });
  }
});

const activeJobs = new Set<string>();

async function triggerPublishJob(jobId: string): Promise<void> {
  if (activeJobs.has(jobId)) return;
  activeJobs.add(jobId);
  try {
    await runMarketplaceUploadJob(jobId);
  } finally {
    activeJobs.delete(jobId);
  }
}

app.post('/api/publish', authenticateWorkerRequest, async (req, res) => {
  try {
    const caller = (req as express.Request & { caller?: AuthenticatedCaller }).caller;
    const jobId = String(req.body?.jobId || '').trim();
    assertValidAccountId(jobId);

    if (!supabaseAdmin) {
      res.status(503).json({ error: 'Supabase admin belum terkonfigurasi.' });
      return;
    }

    const { data: job, error } = await supabaseAdmin
      .from('publishing_jobs')
      .select('id, owner_id')
      .eq('id', jobId)
      .single();

    if (error || !job) {
      res.status(404).json({ error: 'Antrean upload tidak ditemukan.' });
      return;
    }

    if (caller?.userId && job.owner_id !== caller.userId) {
      res.status(403).json({ error: 'Akses ditolak.' });
      return;
    }

    // Run asynchronously so UI receives immediate confirmation and tracks progress via Supabase Realtime
    triggerPublishJob(jobId).catch((err) => {
      console.error('[Worker Publish Error]', err);
    });

    res.status(202).json({ accepted: true, jobId });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Permintaan upload tidak valid.' });
  }
});

app.post('/api/inbox/sync', authenticateWorkerRequest, async (req, res) => {
  try {
    const caller = (req as express.Request & { caller?: AuthenticatedCaller }).caller;
    const accountId = String(req.body?.accountId || '').trim();
    const acc = await assertAccountOwnership(accountId, caller);
    const result = await syncFacebookInboxForAccount(acc.id, acc.owner_id);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal sinkronisasi inbox.' });
  }
});

app.post('/api/inbox/send', authenticateWorkerRequest, async (_req, res) => {
  try {
    const sentCount = await processOutboundMessageQueue();
    res.json({ processed: sentCount });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal memproses pesan keluar.' });
  }
});

// Protected noVNC static assets (requires valid ticket from /open-login)
app.use('/novnc', (req, res, next) => {
  const queryTicket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  const referer = req.headers.referer || '';
  const hasCookie = req.headers.cookie?.includes('omni_vnc_ok=1');
  if (verifyVncTicket(queryTicket)) {
    res.cookie('omni_vnc_ok', '1', {
      httpOnly: true,
      sameSite: 'none',
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      maxAge: 30 * 60 * 1000,
    });
    next();
    return;
  }
  if (hasCookie || (referer.includes('/novnc/') && referer.includes('ticket='))) {
    next();
    return;
  }
  res.status(401).send('Sesi Live Browser kedaluwarsa atau tidak valid. Buka ulang dari dashboard.');
});

if (fs.existsSync(config.novncWebDir)) {
  app.use('/novnc', express.static(config.novncWebDir));
} else {
  app.get('/novnc/*', (_req, res) => {
    res.status(503).send('noVNC assets tidak ditemukan. Jalankan worker via Docker container.');
  });
}

const server = http.createServer(app);

// Multiplex /websockify WebSocket upgrades onto the same HTTP/HTTPS port -> websockify daemon (127.0.0.1:6080)
server.on('upgrade', (req, clientSocket, head) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (!url.pathname.startsWith('/websockify')) {
      clientSocket.destroy();
      return;
    }

    const ticket = url.searchParams.get('ticket');
    if (!verifyVncTicket(ticket)) {
      clientSocket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      clientSocket.destroy();
      return;
    }

    const targetSocket = net.connect(config.websockifyPort, config.websockifyHost, () => {
      const headers = Object.entries(req.headers)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\r\n');
      targetSocket.write(`${req.method} /websockify HTTP/1.1\r\n${headers}\r\n\r\n`);
      if (head.length > 0) targetSocket.write(head);
      targetSocket.pipe(clientSocket);
      clientSocket.pipe(targetSocket);
    });

    targetSocket.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => targetSocket.destroy());
  } catch {
    clientSocket.destroy();
  }
});

const stopLoops = startWorkerBackgroundLoops(triggerPublishJob);

process.on('SIGTERM', () => {
  stopLoops();
  server.close(() => process.exit(0));
});

server.listen(config.port, '0.0.0.0', () => {
  console.log(`[Omni Cloud Worker] Listening on 0.0.0.0:${config.port}`);
  console.log(`[Omni Cloud Worker] Profile dir: ${path.resolve(config.profileBaseDir)}`);
});
