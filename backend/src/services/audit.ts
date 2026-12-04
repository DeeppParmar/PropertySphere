import { newId } from '../lib/crypto.js';
import type { DbClient } from '../db/pool.js';
import { query } from '../db/pool.js';

export async function recordAudit(
  params: {
    actorId?: string | null;
    actorRole?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    details?: Record<string, unknown>;
    requestId?: string;
  },
  tx?: DbClient
): Promise<void> {
  const exec = tx ? tx.query.bind(tx) : query;
  await exec(
    `INSERT INTO audit_logs (id, actor_id, actor_role, action, resource_type, resource_id, details, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      newId('aud'),
      params.actorId ?? null,
      params.actorRole ?? null,
      params.action,
      params.resourceType,
      params.resourceId,
      JSON.stringify(params.details ?? {}),
      params.requestId ?? null,
    ]
  );
}

export async function queueNotification(
  params: {
    userId: string;
    eventType: string;
    title: string;
    body: string;
    channel?: 'in_app' | 'email' | 'webhook';
  },
  tx?: DbClient
): Promise<void> {
  const exec = tx ? tx.query.bind(tx) : query;
  await exec(
    `INSERT INTO notifications (id, user_id, channel, event_type, title, body, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'sent')`,
    [newId('ntf'), params.userId, params.channel ?? 'in_app', params.eventType, params.title, params.body]
  );
}
