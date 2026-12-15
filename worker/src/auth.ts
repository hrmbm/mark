import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { config, createUserSupabaseClient, supabaseAdmin } from './config.js';

export interface AuthenticatedCaller {
  userId: string | null;
  via: 'supabase_jwt' | 'worker_token';
  db: SupabaseClient;
}

interface VncTicketEntry {
  ownerId: string | null;
  expiresAt: number;
}

const vncTickets = new Map<string, VncTicketEntry>();

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createVncTicket(ownerId: string | null): string {
  const now = Date.now();
  for (const [key, entry] of vncTickets.entries()) {
    if (entry.expiresAt < now) vncTickets.delete(key);
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  vncTickets.set(ticket, {
    ownerId,
    expiresAt: now + 30 * 60 * 1000, // 30 minutes
  });
  return ticket;
}

export function verifyVncTicket(ticket: string | null | undefined): boolean {
  if (!ticket) return false;
  const entry = vncTickets.get(ticket);
  if (!entry) return false;
  if (entry.expiresAt < Date.now()) {
    vncTickets.delete(ticket);
    return false;
  }
  return true;
}

export async function authenticateWorkerRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const workerTokenHeader = req.headers['x-worker-token'];
  const authHeader = req.headers.authorization;

  // 1. Optional shared worker secret header
  if (
    config.workerAuthToken &&
    typeof workerTokenHeader === 'string' &&
    safeEqual(workerTokenHeader.trim(), config.workerAuthToken)
  ) {
    if (authHeader?.startsWith('Bearer ')) {
      const jwt = authHeader.slice(7).trim();
      const userClient = createUserSupabaseClient(jwt);
      const { data } = await (supabaseAdmin || userClient).auth.getUser(jwt);
      if (data?.user) {
        (req as Request & { caller?: AuthenticatedCaller }).caller = {
          userId: data.user.id,
          via: 'supabase_jwt',
          db: supabaseAdmin || userClient,
        };
        next();
        return;
      }
    }
    if (supabaseAdmin) {
      (req as Request & { caller?: AuthenticatedCaller }).caller = {
        userId: null,
        via: 'worker_token',
        db: supabaseAdmin,
      };
      next();
      return;
    }
  }

  // 2. Supabase User JWT verification (works locally without any secrets!)
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (config.workerAuthToken && safeEqual(token, config.workerAuthToken) && supabaseAdmin) {
      (req as Request & { caller?: AuthenticatedCaller }).caller = {
        userId: null,
        via: 'worker_token',
        db: supabaseAdmin,
      };
      next();
      return;
    }

    const userClient = createUserSupabaseClient(token);
    const { data, error } = await (supabaseAdmin || userClient).auth.getUser(token);
    if (!error && data.user) {
      (req as Request & { caller?: AuthenticatedCaller }).caller = {
        userId: data.user.id,
        via: 'supabase_jwt',
        db: supabaseAdmin || userClient,
      };
      next();
      return;
    }
  }

  res.status(401).json({
    error: 'Autentikasi gagal. Kirim token Supabase user atau X-Worker-Token yang valid.',
  });
}
