import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { getRequestId, sendError, sendOk } from '../lib/errors.js';
import { createDocumentDownloadToken, newId, sha256Hex } from '../lib/crypto.js';
import { requireAuth } from '../middleware/auth.js';
import { recordAudit } from '../services/audit.js';

const router = Router();

const uploadDocumentSchema = z.object({
  docType: z.enum(['lease_contract', 'id_proof', 'income_proof', 'inspection_report', 'payment_receipt']),
  filename: z.string().min(3).max(180),
  mimeType: z.string().min(3).max(80).default('application/pdf'),
  contentPreview: z.string().min(1).max(4000).default('Synthetic verification document'),
  propertyId: z.string().optional(),
  unitId: z.string().optional(),
  leaseId: z.string().optional(),
  applicationId: z.string().optional(),
});

interface DocRow {
  id: string;
  property_id: string | null;
  unit_id: string | null;
  lease_id: string | null;
  application_id: string | null;
  uploader_id: string;
  owner_id: string | null;
  tenant_id: string | null;
  doc_type: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  storage_key: string;
  sha256: string;
  is_confidential: boolean;
  created_at: string;
}

function canAccessDocument(doc: DocRow, userId: string, role: string): boolean {
  if (role === 'admin') return true;
  if (doc.uploader_id === userId) return true;
  if (role === 'owner' && doc.owner_id === userId) return true;
  if ((role === 'active_tenant' || role === 'prospective_tenant') && doc.tenant_id === userId) return true;
  if (role === 'facility_manager' && doc.doc_type === 'inspection_report') return true;
  if (role === 'broker' && doc.application_id && doc.doc_type !== 'lease_contract' && doc.doc_type !== 'payment_receipt') {
    return true;
  }
  return false;
}

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const { role, id } = req.user!;
    const allRes = await query<DocRow>('SELECT * FROM documents ORDER BY created_at DESC');
    const visible = allRes.rows.filter((doc) => canAccessDocument(doc, id, role));
    sendOk(req, res, visible);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, async (req, res, next) => {
  try {
    const parsed = uploadDocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(req, res, 400, 'VALIDATION_ERROR', 'Invalid document metadata', parsed.error.flatten());
      return;
    }
    const d = parsed.data;
    const docId = newId('doc');
    const safeName = d.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const ownerId = req.user!.role === 'owner' ? req.user!.id : null;
    const tenantId =
      req.user!.role === 'prospective_tenant' || req.user!.role === 'active_tenant' ? req.user!.id : null;

    const ins = await query(
      `INSERT INTO documents (
         id, property_id, unit_id, lease_id, application_id, uploader_id, owner_id, tenant_id,
         doc_type, filename, mime_type, size_bytes, storage_key, sha256
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [
        docId,
        d.propertyId ?? null,
        d.unitId ?? null,
        d.leaseId ?? null,
        d.applicationId ?? null,
        req.user!.id,
        ownerId,
        tenantId,
        d.docType,
        safeName,
        d.mimeType,
        Buffer.byteLength(d.contentPreview, 'utf8'),
        `uploads/${docId}/${safeName}`,
        sha256Hex(d.contentPreview),
      ]
    );
    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'document.uploaded',
      resourceType: 'document',
      resourceId: docId,
      requestId: getRequestId(req),
    });
    sendOk(req, res, ins.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/download', requireAuth, async (req, res, next) => {
  try {
    const docRes = await query<DocRow>('SELECT * FROM documents WHERE id = $1', [req.params.id]);
    const doc = docRes.rows[0];
    if (!doc) {
      sendError(req, res, 404, 'DOCUMENT_NOT_FOUND', 'Document not found');
      return;
    }
    if (!canAccessDocument(doc, req.user!.id, req.user!.role)) {
      await recordAudit({
        actorId: req.user!.id,
        actorRole: req.user!.role,
        action: 'document.access_denied',
        resourceType: 'document',
        resourceId: doc.id,
        requestId: getRequestId(req),
      });
      sendError(req, res, 403, 'DOCUMENT_ACCESS_DENIED', 'You are not authorized to access this confidential document');
      return;
    }

    await recordAudit({
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: 'document.downloaded',
      resourceType: 'document',
      resourceId: doc.id,
      requestId: getRequestId(req),
    });

    const signedToken = createDocumentDownloadToken(doc.id, req.user!.id);
    sendOk(req, res, {
      id: doc.id,
      filename: doc.filename,
      mimeType: doc.mime_type,
      sha256: doc.sha256,
      storageKey: doc.storage_key,
      signedToken,
      sandboxContent: `PropertySphere Verified Document\nDocument: ${doc.filename}\nType: ${doc.doc_type}\nSHA-256: ${doc.sha256}\nAccessed By: ${req.user!.email} (${req.user!.role})`,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
