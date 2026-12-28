// ============================================
// INITIATIVES API - COMPLETE IMPLEMENTATION
// File: backend/routes/initiativesEnhanced.js
// Purpose: Full CRUD + lifecycle management for initiatives
// ============================================

import express from 'express';
import { query, getClient } from '../services/database.js';
import { authenticateToken } from '../middleware/auth.js';
import {
    getSignedUrl,
    upload,
    uploadToSupabase as uploadDocumentFile,
    deleteFromSupabase as deleteDocumentFile
} from '../config/documentStorage.js';
import {
    persistIdempotentMemberNotification,
    sendPushNotification
} from '../services/notificationService.js';
import { log } from '../utils/logger.js';
import { alertStaff } from '../services/staffAlertService.js';
import { broadcastToMembersSafely, campaignIdFor, shortSummary } from '../services/memberBroadcastService.js';

// Member broadcasts only for initiatives members can see; marriage-support
// initiatives are tied to a private request and are never broadcast.
const broadcastBlockedReason = (initiative) => {
    if (initiative?.status !== 'active') {
        return { error: 'Only active initiatives can be broadcast', errorAr: 'لا يمكن إرسال إشعار إلا لمبادرة نشطة' };
    }
    if (initiative?.type === 'marriage_support') {
        return { error: 'Marriage support initiatives are not broadcast', errorAr: 'لا يمكن إرسال إشعار عام لمبادرة دعم زواج' };
    }
    return null;
};
import {
    COMMITTEE_BY_CHAIR_ROLE,
    INITIATIVE_ADMIN_ROLES,
    INITIATIVE_STATUSES,
    initiativeProgress,
    isUuid,
    normalizeInitiativeInput
} from '../utils/initiativeInput.js';

const router = express.Router();

const DONATION_REVIEW_ROLES = new Set([
    'super_admin',
    'admin',
    'financial_manager'
]);

const APPROVED_DONATION_STATUSES = new Set(['approved', 'completed', 'confirmed']);
const CANONICAL_API_ORIGIN = 'https://api.alshailfund.com';

const UNSAFE_RECEIPT_RESPONSE_KEYS = Object.freeze([
    'receipt_url',
    'receipt_path',
    'receipt_file_path',
    'file_path',
    'path',
    'receipt',
    'receipt_metadata',
    'receipt_document',
    '_receipt_metadata_id',
    '_receipt_storage_path',
    '_receipt_original_name',
    '_receipt_file_size',
    '_receipt_mime_type',
    '_entered_by_staff'
]);

const normalizeStatus = (value) => String(value || '').trim().toLowerCase();

const normalizeReviewReason = (value) => String(value || '').trim().replace(/\s+/g, ' ');

const validateRejectionReason = (value) => {
    const reason = normalizeReviewReason(value);
    const meaningfulCharacters = reason.match(/[A-Za-z0-9ء-ي]/g) || [];

    if (reason.length < 10 || reason.length > 500 || meaningfulCharacters.length < 8) {
        return {
            reason,
            error: 'سبب الرفض يجب أن يكون واضحاً ومن 10 إلى 500 حرف'
        };
    }

    return { reason, error: null };
};

const absoluteRequestUrl = (req, value) => {
    if (!value) {
        return null;
    }

    const protocol = req.protocol || 'https';
    const host = req.get?.('host') || 'api.alshailfund.com';
    const requestedOrigin = new URL(`${protocol}://${host}`).origin;
    const requestedHostname = new URL(requestedOrigin).hostname;
    const trustedRequestOrigin = requestedOrigin === CANONICAL_API_ORIGIN
        || ['localhost', '127.0.0.1', '::1'].includes(requestedHostname)
        ? requestedOrigin
        : CANONICAL_API_ORIGIN;
    const signedUrl = new URL(value, `${trustedRequestOrigin}/`);
    const allowedOrigins = new Set([CANONICAL_API_ORIGIN, trustedRequestOrigin]);
    if (!allowedOrigins.has(signedUrl.origin)) {
        throw new Error('Signed document URL has an untrusted origin');
    }
    return signedUrl.toString();
};

const isApprovedDonation = (donation) =>
    APPROVED_DONATION_STATUSES.has(normalizeStatus(donation?.status));

const isGatewaySettledDonation = (donation) => Boolean(
    donation?.payment_id
    && normalizeStatus(donation?.settlement_channel) === 'gateway'
    && normalizeStatus(donation?.status) === 'confirmed'
);

const hasApprovalAudit = (donation) => Boolean(donation?.approved_by || donation?.approval_date);
const hasRejectionAudit = (donation) => Boolean(
    donation?.rejection_reason || donation?.rejected_by_id || donation?.rejected_at
);

const hasCompleteApprovalAudit = (donation) => Boolean(
    isApprovedDonation(donation)
    && donation?.approved_by
    && donation?.approval_date
    && !hasRejectionAudit(donation)
);

const donationReportReviewState = (donation) => {
    // Gateway donations are confirmed by exact provider evidence and are not
    // human receipt-review records. They intentionally have no approver audit.
    if (isGatewaySettledDonation(donation)
        && !hasApprovalAudit(donation)
        && !hasRejectionAudit(donation)) {
        return 'approved';
    }
    if (hasCompleteApprovalAudit(donation)) {
        return 'approved';
    }
    if (normalizeStatus(donation?.status) === 'rejected'
        && donation?.rejection_reason
        && donation?.rejected_by_id
        && donation?.rejected_at
        && !hasApprovalAudit(donation)) {
        return 'rejected';
    }
    if (normalizeStatus(donation?.status) === 'pending'
        && !hasApprovalAudit(donation)
        && !hasRejectionAudit(donation)) {
        return 'pending';
    }
    return 'inconsistent';
};

const donationWithoutRawReceipt = (donation) => {
    const safeDonation = { ...donation };
    for (const unsafeKey of UNSAFE_RECEIPT_RESPONSE_KEYS) {
        delete safeDonation[unsafeKey];
    }
    return safeDonation;
};

const donationDecisionNotification = ({ donation, decision, reason = null }) => {
    if (!donation?.member_id) {
        throw new Error('Initiative donation has no member for review notification');
    }

    const approved = decision === 'approved';
    const initiativeTitle = donation.initiative_title || 'المبادرة العائلية';
    const amount = Number(donation.amount);
    const formattedAmount = Number.isFinite(amount)
        ? new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(amount)
        : String(donation.amount || '');
    const title = approved ? 'تم اعتماد مساهمتك' : 'تم رفض مساهمتك';
    const body = approved
        ? `تم اعتماد مساهمتك بقيمة ${formattedAmount} ر.س في ${initiativeTitle}.`
        : `تم رفض مساهمتك بقيمة ${formattedAmount} ر.س في ${initiativeTitle}. السبب: ${reason}`;

    return {
        title,
        body,
        type: 'initiative_contribution_review',
        priority: 'high',
        relatedId: donation.initiative_id,
        relatedType: 'initiative',
        actionUrl: '/initiatives',
        data: {
            contribution_id: donation.id,
            decision
        }
    };
};

const persistDonationDecisionNotification = async ({ client, donation, decision, reason = null }) => {
    const notification = donationDecisionNotification({ donation, decision, reason });
    const persistence = await persistIdempotentMemberNotification(
        donation.member_id,
        notification,
        {
            client,
            idempotencyKey: `initiative-donation-review:${donation.id}:${decision}`
        }
    );
    return { notification, persistence };
};

const deliverDonationDecisionPush = async ({ donation, decision, notification }) => {
    try {
        const result = await sendPushNotification(
            donation.member_id,
            { title: notification.title, body: notification.body },
            { ...notification.data, type: notification.type }
        );
        if (!result?.success) {
            log.warn('Initiative contribution push was not delivered after commit', {
                donationId: donation.id,
                decision,
                error: result?.error
            });
        }
    } catch (error) {
        // The durable in-app notification was committed with the decision. An
        // idempotent HTTP replay will reuse it and retry this external delivery.
        log.warn('Initiative contribution push failed after commit', {
            donationId: donation.id,
            decision,
            error: error.message
        });
    }
};

// Active privileged identity (users table first, then members) holding one of
// the given roles.
const getPrivilegedIdentity = async (userId, roles) => {
    if (!isUuid(userId)) {
        return null;
    }

    try {
        const result = await query(
            `SELECT id, role, identity_source
               FROM (
                   SELECT id, role, 'users'::text AS identity_source, 1 AS source_priority
                     FROM users
                    WHERE id = $1
                      AND role = ANY($2::text[])
                      AND COALESCE(is_active, true) = true
                      AND COALESCE(NULLIF(LOWER(BTRIM(status)), ''), 'active') = 'active'
                   UNION ALL
                   SELECT id, role, 'members'::text AS identity_source, 2 AS source_priority
                     FROM members
                    WHERE id = $1
                      AND role = ANY($2::text[])
                      AND COALESCE(is_active, true) = true
                      AND COALESCE(NULLIF(LOWER(BTRIM(membership_status)), ''), 'active') = 'active'
                      AND NOT (
                          suspended_at IS NOT NULL
                          AND (reactivated_at IS NULL OR reactivated_at < suspended_at)
                      )
               ) privileged_identity
              ORDER BY source_priority
              LIMIT 1`,
            [userId, roles]
        );
        return result.rows[0] || null;
    } catch (error) {
        log.error('Error checking admin status', { error: error.message });
        return null;
    }
};

const getAdmin = (userId) => getPrivilegedIdentity(userId, INITIATIVE_ADMIN_ROLES);

// A marriage-committee initiative opens an approval request held by the
// committee chair (see routes/initiativeRequests.js for the rest of the chain).
const REQUEST_COMMITTEE = 'marriage';

const openCommitteeRequest = async (client, initiativeId, actor) => {
    await client.query(
        `UPDATE initiatives SET request_stage = 'committee', request_stage_at = NOW() WHERE id = $1`,
        [initiativeId]
    );
    await client.query(
        `INSERT INTO initiative_request_events
           (initiative_id, action, from_stage, to_stage, actor_id, actor_role, actor_name)
         VALUES ($1, 'assigned_to_committee', NULL, 'committee', $2, $3,
                 (SELECT COALESCE(NULLIF(full_name_ar, ''), NULLIF(full_name_en, ''), email) FROM users WHERE id = $2))`,
        [initiativeId, actor.id, actor.role]
    );
};

const alertCommitteeChair = (initiative) => alertStaff({
    roles: Object.keys(COMMITTEE_BY_CHAIR_ROLE).filter((role) => COMMITTEE_BY_CHAIR_ROLE[role] === REQUEST_COMMITTEE),
    title: 'مبادرة جديدة محوّلة إلى لجنة الزواج',
    body: `الطلب رقم ${initiative.serial_number} — ${initiative.title_ar || initiative.title_en || ''}`,
    eventType: 'initiative_request',
    relatedId: initiative.id,
    relatedType: 'initiative',
    idempotencyKey: `initiative-request:assigned:${initiative.id}:${initiative.request_stage_at ? new Date(initiative.request_stage_at).getTime() : 'now'}`
});
const COMMITTEE_CHAIR_ROLES = Object.keys(COMMITTEE_BY_CHAIR_ROLE);

// Admin middleware
const adminOnly = async (req, res, next) => {
    const userId = req.user?.id;
    if (!userId) {
        return res.status(401).json({ success: false, error: 'يرجى تسجيل الدخول أولاً' });
    }

    const admin = await getAdmin(userId);
    if (!admin) {
        return res.status(403).json({ success: false, error: 'ليس لديك صلاحية إدارة المبادرات' });
    }

    req.adminUser = admin;
    next();
};

// Initiative admins, or the chair of the committee the initiative is assigned
// to. Mount after initiativeIdRequired: the chair check reads the initiative.
const adminOrCommitteeChair = async (req, res, next) => {
    const userId = req.user?.id;
    if (!userId) {
        return res.status(401).json({ success: false, error: 'يرجى تسجيل الدخول أولاً' });
    }

    const admin = await getAdmin(userId);
    if (admin) {
        req.adminUser = admin;
        return next();
    }

    const chair = await getPrivilegedIdentity(userId, COMMITTEE_CHAIR_ROLES);
    const committee = chair ? COMMITTEE_BY_CHAIR_ROLE[chair.role] : null;
    if (committee) {
        try {
            const result = await query(
                'SELECT committee FROM initiatives WHERE id = $1',
                [req.params.id]
            );
            if (result.rows[0]?.committee === committee) {
                req.adminUser = chair;
                req.committeeChairOf = committee;
                return next();
            }
        } catch (error) {
            log.error('Error checking initiative committee', { error: error.message });
        }
    }
    return res.status(403).json({ success: false, error: 'ليس لديك صلاحية إدارة المبادرات' });
};

const donationReviewerOnly = (req, res, next) => {
    if (!DONATION_REVIEW_ROLES.has(req.adminUser?.role)) {
        return res.status(403).json({
            success: false,
            error: 'ليس لديك صلاحية مراجعة المساهمات المالية'
        });
    }

    next();
};

const requireUuidParam = (paramName) => (req, res, next) => {
    if (!isUuid(req.params[paramName])) {
        return res.status(400).json({
            success: false,
            error: paramName === 'donationId' ? 'معرّف المساهمة غير صالح' : 'معرّف المبادرة غير صالح'
        });
    }
    next();
};

const initiativeIdRequired = requireUuidParam('id');
const donationIdRequired = requireUuidParam('donationId');

// ============================================
// ADMIN ENDPOINTS
// ============================================

// 1. CREATE INITIATIVE (Admin Only)
router.post('/', authenticateToken, adminOnly, async (req, res) => {
    let client;
    let transactionOpen = false;
    try {
        const { data, errors } = normalizeInitiativeInput(req.body);
        if (errors.length) {
            return res.status(400).json({ success: false, error: errors[0], errors });
        }

        client = await getClient();
        await client.query('BEGIN');
        transactionOpen = true;
        const result = await client.query(
            `INSERT INTO initiatives
             (title, title_ar, title_en, description_ar, description_en, beneficiary_name_ar, beneficiary_name_en,
              target_amount, current_amount, min_contribution, max_contribution, start_date, end_date, status, created_by,
              committee)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12, $13, $14, $15)
             RETURNING *`,
            [data.title_ar || data.title_en, data.title_ar, data.title_en, data.description_ar, data.description_en,
             data.beneficiary_name_ar, data.beneficiary_name_en, data.target_amount ?? null,
             data.min_contribution ?? null, data.max_contribution ?? null,
             data.start_date ?? null, data.end_date ?? null, data.status, req.adminUser.id,
             data.committee ?? null]
        );
        let _data = result.rows[0];
        const opensRequest = _data.committee === REQUEST_COMMITTEE;
        if (opensRequest) {
            await openCommitteeRequest(client, _data.id, req.adminUser);
            _data = { ..._data, request_stage: 'committee', request_stage_at: new Date() };
        }
        await client.query('COMMIT');
        transactionOpen = false;
        if (opensRequest) {
            alertCommitteeChair(_data);
        }

        res.status(201).json({
            success: true,
            message: 'تم إنشاء المبادرة بنجاح',
            initiative: _data
        });
    } catch (error) {
        if (client && transactionOpen) {
            try { await client.query('ROLLBACK'); } catch { /* original error stays authoritative */ }
        }
        log.error('Create initiative error', { error: error.message, code: error.code });
        res.status(500).json({ success: false, error: 'تعذر إنشاء المبادرة، يرجى المحاولة مرة أخرى' });
    } finally {
        client?.release();
    }
});

// 2. UPDATE INITIATIVE (Admin Only)
router.put('/:id', authenticateToken, adminOnly, initiativeIdRequired, async (req, res) => {
    let client;
    let transactionOpen = false;
    try {
        const { id } = req.params;
        const { data: updates, errors } = normalizeInitiativeInput(req.body, { partial: true });
        if (errors.length) {
            return res.status(400).json({ success: false, error: errors[0], errors });
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ success: false, error: 'لا توجد بيانات صالحة للتحديث' });
        }

        if (updates.title_ar !== undefined) {
            updates.title = updates.title_ar;
        } else if (updates.title_en) {
            updates.title = updates.title_en;
        }

        const fields = Object.keys(updates);
        const setClause = fields.map((key, idx) => `${key} = $${idx + 2}`).join(', ');
        const values = Object.values(updates);

        client = await getClient();
        await client.query('BEGIN');
        transactionOpen = true;
        const current = await client.query(
            'SELECT committee, request_stage FROM initiatives WHERE id = $1 FOR UPDATE',
            [id]
        );
        const before = current.rows[0];
        if (!before) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(404).json({ success: false, error: 'المبادرة غير موجودة' });
        }
        const committeeChanges = updates.committee !== undefined && updates.committee !== before.committee;
        // Once the chair has forwarded the request, its committee is settled.
        if (committeeChanges && before.request_stage && before.request_stage !== 'committee') {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_REQUEST_IN_PROGRESS',
                error: 'لا يمكن تغيير اللجنة بعد تحويل الطلب من رئيس اللجنة'
            });
        }

        const result = await client.query(
            `UPDATE initiatives SET ${setClause} WHERE id = $1 RETURNING *`,
            [id, ...values]
        );
        let _data = result.rows[0];
        let opensRequest = false;
        if (committeeChanges) {
            if (updates.committee === REQUEST_COMMITTEE) {
                await openCommitteeRequest(client, id, req.adminUser);
                _data = { ..._data, request_stage: 'committee', request_stage_at: new Date() };
                opensRequest = true;
            } else if (before.request_stage === 'committee') {
                await client.query(
                    'UPDATE initiatives SET request_stage = NULL, request_stage_at = NULL WHERE id = $1',
                    [id]
                );
                _data = { ..._data, request_stage: null, request_stage_at: null };
            }
        }
        await client.query('COMMIT');
        transactionOpen = false;
        if (opensRequest) {
            alertCommitteeChair(_data);
        }

        res.json({
            success: true,
            message: 'تم تحديث المبادرة بنجاح',
            initiative: _data
        });
    } catch (error) {
        if (client && transactionOpen) {
            try { await client.query('ROLLBACK'); } catch { /* original error stays authoritative */ }
        }
        log.error('Update initiative error', { error: error.message, code: error.code });
        res.status(500).json({ success: false, error: 'تعذر تحديث المبادرة، يرجى المحاولة مرة أخرى' });
    } finally {
        client?.release();
    }
});

// 3. DELETE INITIATIVE (Admin Only)
router.delete('/:id', authenticateToken, adminOnly, initiativeIdRequired, async (req, res) => {
    try {
        const { id } = req.params;

        const result = await query(
            'DELETE FROM initiatives WHERE id = $1 RETURNING *',
            [id]
        );
        const _data = result.rows[0];

        if (!_data) {
            return res.status(404).json({ error: 'Initiative not found' });
        }

        res.json({
            message: 'Initiative deleted successfully',
            initiative: _data
        });
    } catch (error) {
        log.error('Delete initiative error', { error: error.message });
        const isEvidenceConflict = error.code === '23514';
        res.status(isEvidenceConflict ? 409 : 500).json({
            success: false,
            ...(isEvidenceConflict ? { code: 'INITIATIVE_EVIDENCE_CONFLICT' } : {}),
            error: isEvidenceConflict
                ? 'تعذر اعتماد المساهمة لأن إيصال التحويل غير صالح أو تغيرت بياناته'
                : error.message
        });
    }
});

// 4. CHANGE INITIATIVE STATUS (Admin Only)
router.patch('/:id/status', authenticateToken, adminOnly, initiativeIdRequired, async (req, res) => {
    try {
        const { id } = req.params;
        const { status, completion_notes } = req.body;

        if (!INITIATIVE_STATUSES.includes(status)) {
            return res.status(400).json({ success: false, error: 'حالة المبادرة غير صالحة' });
        }

        // Build dynamic SET clause
        const setClauses = ['status = $2'];
        const params = [id, status];
        let paramIdx = 3;

        if (status === 'archived') {
            setClauses.push(`archived_at = $${paramIdx}`);
            params.push(new Date());
            paramIdx++;
            setClauses.push(`archived_by = $${paramIdx}`);
            params.push(req.adminUser.id);
            paramIdx++;
        }

        if (completion_notes) {
            setClauses.push(`completion_notes = $${paramIdx}`);
            params.push(completion_notes);
            paramIdx++;
        }

        const result = await query(
            `UPDATE initiatives SET ${setClauses.join(', ')} WHERE id = $1 RETURNING *`,
            params
        );
        const _data = result.rows[0];

        if (!_data) {
            return res.status(404).json({ error: 'Initiative not found' });
        }

        res.json({
            message: `Initiative ${status} successfully`,
            initiative: _data
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 3b. INITIATIVES OF THE CALLER'S COMMITTEE (committee chair)
router.get('/committee/mine', authenticateToken, async (req, res) => {
    try {
        const chair = await getPrivilegedIdentity(req.user?.id, COMMITTEE_CHAIR_ROLES);
        const committee = chair ? COMMITTEE_BY_CHAIR_ROLE[chair.role] : null;
        if (!committee) {
            return res.status(403).json({ success: false, error: 'ليس لديك لجنة مبادرات' });
        }
        const result = await query(
            `SELECT i.id, i.serial_number, i.title_ar, i.title_en, i.status, i.target_amount, i.current_amount,
                    i.committee, i.created_at, i.request_stage,
                    (SELECT COUNT(*)::int FROM initiative_donations d
                      WHERE d.initiative_id = i.id
                        AND LOWER(BTRIM(COALESCE(d.status, ''))) = 'pending') AS pending_count
               FROM initiatives i
              WHERE i.committee = $1
                AND i.status IN ('active', 'completed')
              ORDER BY i.created_at DESC`,
            [committee]
        );
        res.json({ success: true, committee, initiatives: result.rows });
    } catch (error) {
        log.error('Committee initiatives error', { error: error.message });
        res.status(500).json({ success: false, error: 'تعذر تحميل مبادرات اللجنة' });
    }
});

// 4. GET ALL INITIATIVES (Admin - All statuses)
router.get('/admin/all', authenticateToken, adminOnly, async (req, res) => {
    try {
        const { status } = req.query;

        if (status && !INITIATIVE_STATUSES.includes(status)) {
            return res.status(400).json({ success: false, error: 'حالة المبادرة غير صالحة' });
        }

        let sql = 'SELECT * FROM initiatives';
        const params = [];

        if (status) {
            sql += ' WHERE status = $1';
            params.push(status);
        } else {
            // Archived initiatives are hidden unless requested with status=archived.
            sql += " WHERE status IS DISTINCT FROM 'archived'";
        }

        sql += ' ORDER BY created_at DESC';

        const result = await query(sql, params);

        res.json({ initiatives: result.rows });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 5. GET INITIATIVE DETAILS WITH CONTRIBUTIONS (Admin)
router.get('/:id/details', authenticateToken, initiativeIdRequired, adminOrCommitteeChair, async (req, res) => {
    let client;
    let transactionOpen = false;
    try {
        const { id } = req.params;

        // Initiative totals and donation-derived stats must come from one
        // authoritative snapshot, especially immediately after a review.
        client = await getClient();
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        transactionOpen = true;
        const initResult = await client.query(
            'SELECT * FROM initiatives WHERE id = $1',
            [id]
        );

        const initiative = initResult.rows[0];
        if (!initiative) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(404).json({ error: 'Initiative not found' });
        }

        const donResult = await client.query(
            `SELECT d.*,
                CASE WHEN d.settlement_channel = 'gateway' THEN p.processed_at
                     ELSE d.payment_date END AS original_payment_date,
                reversal.gateway_reversal,
                dm.id AS _receipt_metadata_id,
                dm.file_path AS _receipt_storage_path,
                dm.original_name AS _receipt_original_name,
                dm.file_size AS _receipt_file_size,
                dm.file_type AS _receipt_mime_type,
                (dm.id IS NOT NULL AND dm.uploaded_by IS DISTINCT FROM d.member_id) AS _entered_by_staff,
                json_build_object(
                    'id', m.id,
                    'full_name', m.full_name,
                    'full_name_en', m.full_name_en,
                    'membership_number', m.membership_number
                ) AS donor
             FROM initiative_donations d
             LEFT JOIN payments p ON p.id = d.payment_id
             LEFT JOIN members m ON m.id = d.member_id
             LEFT JOIN LATERAL (
                 SELECT json_build_object(
                     'id', r.id,
                     'reversal_kind', r.reversal_kind,
                     'target_payment_status', r.target_payment_status,
                     'amount_minor', r.amount_minor,
                     'currency', r.currency,
                     'created_at', r.created_at
                 ) AS gateway_reversal
                   FROM initiative_donation_reversals r
                  WHERE r.donation_id = d.id
                  LIMIT 1
             ) reversal ON true
             LEFT JOIN documents_metadata dm
               ON dm.id = d.receipt_document_id
              AND dm.status = 'active'
              AND dm.member_id = d.member_id
              AND dm.category = 'receipts'
             WHERE d.initiative_id = $1
             ORDER BY d.created_at DESC`,
            [id]
        );
        await client.query('COMMIT');
        transactionOpen = false;

        const donations = (donResult.rows || []).map((row) => {
            const receiptMetadataId = row._receipt_metadata_id;
            const receiptStoragePath = row._receipt_storage_path;
            const receiptOriginalName = row._receipt_original_name;
            const receiptFileSize = row._receipt_file_size;
            const receiptMimeType = row._receipt_mime_type;
            const safeDonation = donationWithoutRawReceipt(row);

            let signedReceiptUrl = null;
            if (receiptMetadataId && receiptStoragePath) {
                try {
                    signedReceiptUrl = absoluteRequestUrl(req, getSignedUrl(receiptStoragePath));
                } catch (error) {
                    log.warn('Could not sign initiative receipt for report', {
                        donationId: row.id,
                        error: error.message
                    });
                }
            }

            return {
                ...safeDonation,
                review_state: donationReportReviewState(row),
                // gateway: paid in the app through the payment provider.
                // staff_entry: a transfer paid outside the app and recorded by staff.
                // member_transfer: the member uploaded the transfer receipt in the app.
                entry_source: normalizeStatus(row.settlement_channel) === 'gateway'
                    ? 'gateway'
                    : (row._entered_by_staff ? 'staff_entry' : 'member_transfer'),
                reviewable: !isGatewaySettledDonation(row),
                receipt_required: !isGatewaySettledDonation(row),
                net_amount: row.gateway_reversal
                    ? Math.max(0, parseFloat(row.amount) - (Number(row.gateway_reversal.amount_minor) / 100))
                    : parseFloat(row.amount),
                receipt_url: signedReceiptUrl,
                receipt_document: receiptMetadataId ? {
                    id: receiptMetadataId,
                    original_name: receiptOriginalName,
                    file_size: receiptFileSize,
                    mime_type: receiptMimeType,
                    receipt_url: signedReceiptUrl
                } : null
            };
        });

        // Calculate stats
        const totalDonations = donations.length;
        const uniqueDonors = new Set(donations.map(d => d.member_id)).size;
        const approvedAmount = donations
            .filter(d => d.review_state === 'approved')
            .reduce((sum, d) => sum + d.net_amount, 0);

        res.json({
            initiative,
            donations,
            stats: {
                totalDonations,
                uniqueDonors,
                approvedAmount,
                progressPercentage: initiativeProgress(approvedAmount, initiative.target_amount)
            }
        });
    } catch (error) {
        if (client && transactionOpen) {
            try {
                await client.query('ROLLBACK');
            } catch {
                // Preserve the report error that caused the rollback.
            }
        }
        res.status(500).json({ error: error.message });
    } finally {
        client?.release();
    }
});

// 6. APPROVE DONATION (Financial Admin Only)
router.patch('/donations/:donationId/approve', authenticateToken, adminOnly, donationReviewerOnly, donationIdRequired, async (req, res) => {
    let client;
    let transactionOpen = false;
    try {
        const { donationId } = req.params;

        client = await getClient();
        await client.query('BEGIN');
        transactionOpen = true;
        const { rows } = await client.query(
            `SELECT d.*,
                    COALESCE(NULLIF(i.title_ar, ''), NULLIF(i.title_en, ''), i.title) AS initiative_title
               FROM initiative_donations d
               JOIN initiatives i ON i.id = d.initiative_id
              WHERE d.id = $1
              FOR UPDATE OF i, d`,
            [donationId]
        );
        const donation = rows[0];

        if (!donation) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(404).json({ success: false, error: 'المساهمة غير موجودة' });
        }

        if (isGatewaySettledDonation(donation)) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_GATEWAY_DONATION_NOT_REVIEWABLE',
                error: 'المساهمة مسددة إلكترونياً ومثبتة من مزود الدفع ولا تقبل اعتماداً يدوياً'
            });
        }

        // A lost HTTP response may cause the administrator to retry. Once the
        // row is approved, return the original reviewer/timestamp untouched.
        if (isApprovedDonation(donation)) {
            if (!hasCompleteApprovalAudit(donation)) {
                await client.query('ROLLBACK');
                transactionOpen = false;
                return res.status(409).json({
                    success: false,
                    code: 'INITIATIVE_APPROVAL_AUDIT_INCOMPLETE',
                    error: 'سجل الاعتماد القديم غير مكتمل ولا يمكن اعتباره قراراً نهائياً'
                });
            }
            const { notification } = await persistDonationDecisionNotification({
                client,
                donation,
                decision: 'approved'
            });
            await client.query('COMMIT');
            transactionOpen = false;
            await deliverDonationDecisionPush({
                donation,
                decision: 'approved',
                notification
            });
            return res.json({
                success: true,
                idempotent_replay: true,
                message: 'تم اعتماد هذه المساهمة مسبقاً',
                donation: donationWithoutRawReceipt(donation)
            });
        }

        if (normalizeStatus(donation.status) === 'pending'
            && (hasApprovalAudit(donation) || hasRejectionAudit(donation))) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_DONATION_REVIEW_AUDIT_INCOMPLETE',
                error: 'سجل المراجعة القديم غير متسق ولا يمكن تعديله تلقائياً'
            });
        }

        if (normalizeStatus(donation.status) !== 'pending') {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_DONATION_NOT_PENDING',
                error: 'لا يمكن اعتماد مساهمة خرجت من قائمة المراجعة'
            });
        }

        if (String(donation.payment_method || '').trim().toLowerCase() !== 'bank_transfer') {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'UNVERIFIED_INITIATIVE_PAYMENT_METHOD',
                error: 'لا يمكن اعتماد مساهمة إلكترونية غير موثقة'
            });
        }
        if (!donation.receipt_document_id) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_RECEIPT_REQUIRED',
                error: 'لا يمكن اعتماد المساهمة قبل إرفاق إيصال التحويل المؤرشف'
            });
        }

        await client.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
            [donation.receipt_document_id]
        );
        const receipt = await client.query(
            `SELECT id
               FROM documents_metadata
              WHERE id = $1 AND member_id = $2
                AND category = 'receipts' AND status = 'active'`,
            [donation.receipt_document_id, donation.member_id]
        );
        if (!receipt.rows[0]) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_RECEIPT_INVALID',
                error: 'إيصال المساهمة غير متاح أو لا يخص العضو صاحب المساهمة'
            });
        }

        const claimedReceipt = await client.query(
            `SELECT id
               FROM initiative_donations
              WHERE receipt_document_id = $1
                AND id <> $2
                AND (
                    LOWER(BTRIM(COALESCE(status, ''))) IN ('approved', 'completed', 'confirmed')
                    OR approved_by IS NOT NULL
                )
              LIMIT 1`,
            [donation.receipt_document_id, donationId]
        );
        if (claimedReceipt.rows[0]) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_RECEIPT_ALREADY_CLAIMED',
                error: 'هذا الإيصال مستخدم مسبقاً لاعتماد مساهمة أخرى'
            });
        }

        const result = await client.query(
            `UPDATE initiative_donations
                SET approved_by = $1, approval_date = NOW(), status = 'completed'
              WHERE id = $2
                AND LOWER(BTRIM(COALESCE(status, ''))) = 'pending'
              RETURNING *`,
            [req.adminUser.id, donationId]
        );
        const _data = result.rows[0];
        if (!_data) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_DONATION_STATE_CHANGED',
                error: 'تغيرت حالة المساهمة أثناء المراجعة، حدّث التقرير وحاول مجدداً'
            });
        }

        // Trigger will auto-update initiative current_amount
        const approvedDonation = { ..._data, initiative_title: donation.initiative_title };
        const { notification } = await persistDonationDecisionNotification({
            client,
            donation: approvedDonation,
            decision: 'approved'
        });
        await client.query('COMMIT');
        transactionOpen = false;
        await deliverDonationDecisionPush({
            donation: approvedDonation,
            decision: 'approved',
            notification
        });

        res.json({
            success: true,
            idempotent_replay: false,
            message: 'تم اعتماد المساهمة بنجاح',
            donation: donationWithoutRawReceipt(approvedDonation)
        });
    } catch (error) {
        if (client && transactionOpen) {
            try {
                await client.query('ROLLBACK');
            } catch {
                // The original error remains authoritative.
            }
        }
        const isEvidenceConflict = error.code === '23514';
        log.error('Approve initiative donation error', { error: error.message, code: error.code });
        res.status(isEvidenceConflict ? 409 : 500).json({
            success: false,
            ...(isEvidenceConflict ? { code: 'INITIATIVE_EVIDENCE_CONFLICT' } : {}),
            error: isEvidenceConflict
                ? 'تعذر اعتماد المساهمة لأن إيصال التحويل غير صالح أو تغيرت بياناته'
                : 'تعذر اعتماد المساهمة، يرجى المحاولة مرة أخرى'
        });
    } finally {
        client?.release();
    }
});

// 7. REJECT DONATION (Financial Admin Only)
router.patch('/donations/:donationId/reject', authenticateToken, adminOnly, donationReviewerOnly, donationIdRequired, async (req, res) => {
    const { reason, error: reasonError } = validateRejectionReason(req.body?.reason);
    if (reasonError) {
        return res.status(400).json({ success: false, error: reasonError });
    }

    let client;
    let transactionOpen = false;
    try {
        const { donationId } = req.params;
        client = await getClient();
        await client.query('BEGIN');
        transactionOpen = true;

        const { rows } = await client.query(
            `SELECT d.*,
                    COALESCE(NULLIF(i.title_ar, ''), NULLIF(i.title_en, ''), i.title) AS initiative_title
               FROM initiative_donations d
               JOIN initiatives i ON i.id = d.initiative_id
              WHERE d.id = $1
              FOR UPDATE OF i, d`,
            [donationId]
        );
        const donation = rows[0];

        if (!donation) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(404).json({ success: false, error: 'المساهمة غير موجودة' });
        }

        if (isGatewaySettledDonation(donation)) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_GATEWAY_DONATION_NOT_REVIEWABLE',
                error: 'المساهمة مسددة إلكترونياً ومثبتة من مزود الدفع ولا تقبل رفضاً يدوياً'
            });
        }

        if (normalizeStatus(donation.status) === 'rejected') {
            const originalReason = normalizeReviewReason(donation.rejection_reason);
            if (!originalReason || !donation.rejected_by_id || !donation.rejected_at
                || hasApprovalAudit(donation)) {
                await client.query('ROLLBACK');
                transactionOpen = false;
                return res.status(409).json({
                    success: false,
                    code: 'INITIATIVE_REJECTION_AUDIT_INCOMPLETE',
                    error: 'سجل الرفض القديم غير مكتمل ولا يمكن تعديله تلقائياً'
                });
            }
            if (originalReason !== reason) {
                await client.query('ROLLBACK');
                transactionOpen = false;
                return res.status(409).json({
                    success: false,
                    code: 'INITIATIVE_REJECTION_AUDIT_IMMUTABLE',
                    error: 'تم رفض المساهمة مسبقاً ولا يمكن تغيير سبب الرفض المسجل'
                });
            }

            const { notification } = await persistDonationDecisionNotification({
                client,
                donation,
                decision: 'rejected',
                reason: originalReason
            });
            await client.query('COMMIT');
            transactionOpen = false;
            await deliverDonationDecisionPush({
                donation,
                decision: 'rejected',
                notification
            });
            return res.json({
                success: true,
                idempotent_replay: true,
                message: 'تم رفض هذه المساهمة مسبقاً',
                donation: donationWithoutRawReceipt(donation)
            });
        }

        if (normalizeStatus(donation.status) === 'pending'
            && (hasApprovalAudit(donation) || hasRejectionAudit(donation))) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_DONATION_REVIEW_AUDIT_INCOMPLETE',
                error: 'سجل المراجعة القديم غير متسق ولا يمكن تعديله تلقائياً'
            });
        }

        if (normalizeStatus(donation.status) !== 'pending') {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_DONATION_NOT_PENDING',
                error: isApprovedDonation(donation)
                    ? 'لا يمكن رفض مساهمة معتمدة'
                    : 'لا يمكن رفض مساهمة خرجت من قائمة المراجعة'
            });
        }

        const canonicalAuditColumns = ['rejection_reason', 'rejected_by_id', 'rejected_at'];
        const auditSchemaReady = canonicalAuditColumns.every((column) =>
            Object.prototype.hasOwnProperty.call(donation, column)
        );
        if (!auditSchemaReady) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            log.error('Initiative rejection audit migration is not applied', { donationId });
            return res.status(503).json({
                success: false,
                code: 'INITIATIVE_REVIEW_SCHEMA_NOT_READY',
                error: 'تعذر تسجيل الرفض بأمان لأن تحديث قاعدة البيانات غير مكتمل'
            });
        }

        const updatedAtAssignment = Object.prototype.hasOwnProperty.call(donation, 'updated_at')
            ? ', updated_at = NOW()'
            : '';
        const { rows: updatedRows } = await client.query(
            `UPDATE initiative_donations
                SET status = 'rejected',
                    rejection_reason = $1,
                    rejected_by_id = $2,
                    rejected_at = NOW()
                    ${updatedAtAssignment}
              WHERE id = $3
                AND LOWER(BTRIM(COALESCE(status, ''))) = 'pending'
              RETURNING *`,
            [reason, req.adminUser.id, donationId]
        );
        const updatedDonation = updatedRows[0];
        if (!updatedDonation) {
            await client.query('ROLLBACK');
            transactionOpen = false;
            return res.status(409).json({
                success: false,
                code: 'INITIATIVE_DONATION_STATE_CHANGED',
                error: 'تغيرت حالة المساهمة أثناء المراجعة، حدّث التقرير وحاول مجدداً'
            });
        }

        // A pending contribution is excluded from initiative totals. Rejection
        // updates only its review state; the amount ledger remains unchanged.
        const rejectedDonation = {
            ...updatedDonation,
            initiative_title: donation.initiative_title
        };
        const { notification } = await persistDonationDecisionNotification({
            client,
            donation: rejectedDonation,
            decision: 'rejected',
            reason
        });
        await client.query('COMMIT');
        transactionOpen = false;
        await deliverDonationDecisionPush({
            donation: rejectedDonation,
            decision: 'rejected',
            notification
        });

        res.json({
            success: true,
            idempotent_replay: false,
            message: 'تم رفض المساهمة وتسجيل السبب',
            donation: donationWithoutRawReceipt(rejectedDonation)
        });
    } catch (error) {
        if (client && transactionOpen) {
            try {
                await client.query('ROLLBACK');
            } catch {
                // The original error remains authoritative.
            }
        }
        log.error('Reject initiative donation error', { error: error.message, code: error.code });
        res.status(500).json({
            success: false,
            error: 'تعذر رفض المساهمة، يرجى المحاولة مرة أخرى'
        });
    } finally {
        client?.release();
    }
});

// 7b. RECORD A TRANSFER PAID OUTSIDE THE APP (Financial Admin Only)
// The member paid by bank transfer directly; staff attach the transfer receipt
// and the contribution is recorded and approved in one step. The receipt is
// archived under the member (uploaded_by = the staff account), so the same
// database evidence rules as a member-submitted transfer still apply.
const manualContributionReceiptUpload = (req, res, next) => {
    upload.single('receipt')(req, res, (error) => {
        if (!error) {
            return next();
        }
        return res.status(400).json({
            success: false,
            error: error.code === 'LIMIT_FILE_SIZE'
                ? 'حجم صورة الإيصال أكبر من الحد المسموح (10 ميجابايت)'
                : 'صيغة الإيصال غير مدعومة. استخدم JPG أو PNG أو WebP أو PDF.'
        });
    });
};

// A financial reviewer's entry is approved on save. A committee chair's entry
// stays pending until a reviewer approves or deletes it.
const manualContributionRecorderOnly = (req, res, next) => {
    if (req.committeeChairOf || DONATION_REVIEW_ROLES.has(req.adminUser?.role)) {
        return next();
    }
    return res.status(403).json({
        success: false,
        error: 'ليس لديك صلاحية تسجيل المساهمات المالية'
    });
};

const MANUAL_CONTRIBUTION_MAX_AMOUNT = 1_000_000;
const MANUAL_CONTRIBUTION_STATUSES = new Set(['active', 'completed']);

const manualContributionReference = () => {
    const timestamp = Date.now().toString().slice(-6);
    const random = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `CT-${new Date().getFullYear()}-${timestamp}${random}`;
};

// Accepts YYYY-MM-DD only; returns null for anything else or a future date.
const parseManualPaymentDate = (value) => {
    if (value === undefined || value === null || String(value).trim() === '') {
        return new Date().toISOString().slice(0, 10);
    }
    const text = String(value).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        return null;
    }
    const parsed = new Date(`${text}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
        return null;
    }
    // One day of tolerance covers the Riyadh/UTC date boundary.
    if (parsed.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
        return null;
    }
    return text;
};

router.post(
    '/:id/manual-contributions',
    authenticateToken,
    initiativeIdRequired,
    adminOrCommitteeChair,
    manualContributionRecorderOnly,
    manualContributionReceiptUpload,
    async (req, res) => {
        let client;
        let transactionOpen = false;
        let savedFilePath = null;
        const fail = async (status, body) => {
            if (client && transactionOpen) {
                await client.query('ROLLBACK');
                transactionOpen = false;
            }
            return res.status(status).json({ success: false, ...body });
        };

        try {
            const { id } = req.params;
            const memberId = String(req.body?.member_id || '').trim();
            const clientRequestId = String(req.body?.client_request_id || '').trim() || null;
            const notes = normalizeReviewReason(req.body?.notes) || null;
            const amount = Number(req.body?.amount);
            const paymentDate = parseManualPaymentDate(req.body?.payment_date);

            if (!isUuid(memberId)) {
                return fail(400, { error: 'يجب اختيار العضو المساهم' });
            }
            if (clientRequestId && !isUuid(clientRequestId)) {
                return fail(400, { error: 'معرف عملية المساهمة غير صالح' });
            }
            if (!Number.isFinite(amount) || amount <= 0 || amount > MANUAL_CONTRIBUTION_MAX_AMOUNT) {
                return fail(400, { error: 'مبلغ المساهمة غير صالح' });
            }
            if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) {
                return fail(400, { error: 'مبلغ المساهمة لا يقبل أكثر من خانتين عشريتين' });
            }
            if (!paymentDate) {
                return fail(400, { error: 'تاريخ الحوالة غير صالح أو في المستقبل' });
            }
            if (notes && notes.length > 500) {
                return fail(400, { error: 'الملاحظات طويلة جداً؛ الحد الأقصى 500 حرف' });
            }
            // Only a documented bank transfer is accepted outside the gateway.
            const method = String(req.body?.payment_method || 'bank_transfer').trim().toLowerCase();
            if (method !== 'bank_transfer') {
                return fail(400, {
                    code: 'UNVERIFIED_INITIATIVE_PAYMENT_METHOD',
                    error: 'الإضافة اليدوية تقبل الحوالة البنكية الموثقة بإيصال فقط'
                });
            }

            client = await getClient();
            await client.query('BEGIN');
            transactionOpen = true;

            // Lock order: initiative, then contribution, then receipt.
            const initiativeResult = await client.query(
                `SELECT id, status, committee, request_stage,
                        COALESCE(NULLIF(title_ar, ''), NULLIF(title_en, ''), title) AS title
                   FROM initiatives
                  WHERE id = $1
                  FOR UPDATE`,
                [id]
            );
            const initiative = initiativeResult.rows[0];
            if (!initiative) {
                return fail(404, { error: 'المبادرة غير موجودة' });
            }
            // Re-checked under the lock: the assignment may have changed since
            // the access middleware read it.
            if (req.committeeChairOf && initiative.committee !== req.committeeChairOf) {
                return fail(403, { error: 'ليس لديك صلاحية إدارة المبادرات' });
            }
            // The chair's list is final once he forwards the request.
            if (req.committeeChairOf && initiative.request_stage && initiative.request_stage !== 'committee') {
                return fail(409, {
                    code: 'INITIATIVE_REQUEST_FORWARDED',
                    error: 'تم تحويل الطلب إلى المدير التنفيذي ولا يمكن إضافة مساهمين الآن'
                });
            }
            if (!MANUAL_CONTRIBUTION_STATUSES.has(normalizeStatus(initiative.status))) {
                return fail(409, {
                    code: 'INITIATIVE_NOT_OPEN_FOR_MANUAL_CONTRIBUTION',
                    error: 'لا يمكن إضافة مساهمة لمبادرة مسودة أو مؤرشفة'
                });
            }

            // A lost response may make the admin submit again: return the
            // original row instead of recording the same transfer twice.
            if (clientRequestId) {
                const replay = await client.query(
                    `SELECT * FROM initiative_donations
                      WHERE member_id = $1 AND client_request_id = $2
                      LIMIT 1`,
                    [memberId, clientRequestId]
                );
                if (replay.rows[0]) {
                    await client.query('COMMIT');
                    transactionOpen = false;
                    return res.json({
                        success: true,
                        idempotent_replay: true,
                        message: 'تم تسجيل هذه المساهمة مسبقاً',
                        donation: donationWithoutRawReceipt(replay.rows[0])
                    });
                }
            }

            if (!req.file) {
                return fail(400, {
                    code: 'INITIATIVE_RECEIPT_REQUIRED',
                    error: 'يجب إرفاق صورة إيصال الحوالة'
                });
            }

            const memberResult = await client.query(
                'SELECT id, full_name FROM members WHERE id = $1',
                [memberId]
            );
            if (!memberResult.rows[0]) {
                return fail(404, { error: 'العضو غير موجود' });
            }

            const reference = manualContributionReference();
            const uploaded = await uploadDocumentFile(req.file, memberId, 'receipts');
            savedFilePath = uploaded.path;

            const documentResult = await client.query(
                `INSERT INTO documents_metadata (
                   member_id, uploaded_by, title, description, category,
                   file_path, file_size, file_type, original_name, status
                 ) VALUES ($1, $2, $3, $4, 'receipts', $5, $6, $7, $8, 'active')
                 RETURNING id`,
                [
                    memberId,
                    req.adminUser.id,
                    `وصل مساهمة - ${initiative.title || 'مبادرة عائلية'}`,
                    notes || `مساهمة رقم ${reference} (إدخال يدوي من الإدارة)`,
                    uploaded.path,
                    uploaded.size,
                    uploaded.type,
                    req.file.originalname
                ]
            );

            const inserted = await client.query(
                `INSERT INTO initiative_donations (
                   initiative_id, member_id, amount, payment_method, status,
                   payment_reference, notes, payment_date,
                   receipt_document_id, client_request_id
                 ) VALUES ($1, $2, $3, 'bank_transfer', 'pending', $4, $5, $6, $7, $8)
                 RETURNING *`,
                [id, memberId, amount, reference, notes, paymentDate,
                    documentResult.rows[0].id, clientRequestId]
            );

            if (req.committeeChairOf) {
                await client.query('COMMIT');
                transactionOpen = false;
                savedFilePath = null;
                log.info('Committee initiative contribution recorded for review', {
                    donationId: inserted.rows[0].id,
                    initiativeId: id,
                    memberId,
                    recordedBy: req.adminUser.id
                });
                return res.status(201).json({
                    success: true,
                    idempotent_replay: false,
                    pending_review: true,
                    message: 'تمت إضافة المساهمة وإرسالها للإدارة للاعتماد',
                    donation: donationWithoutRawReceipt(inserted.rows[0])
                });
            }

            // Same transition as the review route, so the amount trigger and
            // the approval-audit constraint see an ordinary approval.
            const approved = await client.query(
                `UPDATE initiative_donations
                    SET approved_by = $1, approval_date = NOW(), status = 'completed'
                  WHERE id = $2
                  RETURNING *`,
                [req.adminUser.id, inserted.rows[0].id]
            );
            const donation = { ...approved.rows[0], initiative_title: initiative.title };

            const { notification } = await persistDonationDecisionNotification({
                client,
                donation,
                decision: 'approved'
            });
            await client.query('COMMIT');
            transactionOpen = false;
            savedFilePath = null;

            log.info('Manual initiative contribution recorded', {
                donationId: donation.id,
                initiativeId: id,
                memberId,
                recordedBy: req.adminUser.id
            });
            await deliverDonationDecisionPush({ donation, decision: 'approved', notification });

            return res.status(201).json({
                success: true,
                idempotent_replay: false,
                message: 'تمت إضافة المساهمة واعتمادها',
                donation: donationWithoutRawReceipt(donation)
            });
        } catch (error) {
            if (client && transactionOpen) {
                try {
                    await client.query('ROLLBACK');
                } catch {
                    // The original error remains authoritative.
                }
            }
            if (savedFilePath) {
                try {
                    await deleteDocumentFile(savedFilePath);
                } catch (cleanupError) {
                    log.warn('Failed to clean up manual contribution receipt', {
                        error: cleanupError.message
                    });
                }
            }
            const isDuplicate = error.code === '23505';
            const isEvidenceConflict = error.code === '23514';
            log.error('Manual initiative contribution error', { error: error.message, code: error.code });
            return res.status(isDuplicate || isEvidenceConflict ? 409 : 500).json({
                success: false,
                error: isDuplicate
                    ? 'هذه المساهمة مسجلة مسبقاً، حدّث التقرير'
                    : isEvidenceConflict
                        ? 'تعذر تسجيل المساهمة لأن إيصال الحوالة غير صالح'
                        : 'تعذر تسجيل المساهمة، يرجى المحاولة مرة أخرى'
            });
        } finally {
            client?.release();
        }
    }
);

// 7c. DELETE A STAFF-ENTERED CONTRIBUTION THAT WAS NEVER REVIEWED
// Only an entry recorded by staff (its receipt was uploaded by someone other
// than the member) that is still pending can be removed. A member's own
// submission is rejected with a reason instead, and reviewed rows are
// permanent financial evidence.
router.delete('/donations/:donationId/staff-entry', authenticateToken, adminOnly, donationReviewerOnly, donationIdRequired, async (req, res) => {
    let client;
    let transactionOpen = false;
    const fail = async (status, body) => {
        if (client && transactionOpen) {
            await client.query('ROLLBACK');
            transactionOpen = false;
        }
        return res.status(status).json({ success: false, ...body });
    };
    try {
        const { donationId } = req.params;
        client = await getClient();
        await client.query('BEGIN');
        transactionOpen = true;

        const { rows } = await client.query(
            `SELECT d.*, dm.uploaded_by AS _receipt_uploaded_by
               FROM initiative_donations d
               JOIN initiatives i ON i.id = d.initiative_id
               LEFT JOIN documents_metadata dm ON dm.id = d.receipt_document_id
              WHERE d.id = $1
              FOR UPDATE OF i, d`,
            [donationId]
        );
        const donation = rows[0];
        if (!donation) {
            return fail(404, { error: 'المساهمة غير موجودة' });
        }
        if (normalizeStatus(donation.status) !== 'pending'
            || hasApprovalAudit(donation)
            || hasRejectionAudit(donation)
            || normalizeStatus(donation.settlement_channel) === 'gateway') {
            return fail(409, {
                code: 'INITIATIVE_DONATION_NOT_PENDING',
                error: 'لا يمكن حذف مساهمة تمت مراجعتها أو سُددت إلكترونياً'
            });
        }
        if (!donation._receipt_uploaded_by || donation._receipt_uploaded_by === donation.member_id) {
            return fail(409, {
                code: 'INITIATIVE_DONATION_NOT_STAFF_ENTRY',
                error: 'هذه المساهمة أرسلها العضو بنفسه؛ استخدم الرفض مع ذكر السبب'
            });
        }

        const deleted = await client.query(
            `DELETE FROM initiative_donations
              WHERE id = $1
                AND LOWER(BTRIM(COALESCE(status, ''))) = 'pending'
              RETURNING id`,
            [donationId]
        );
        if (!deleted.rows[0]) {
            return fail(409, {
                code: 'INITIATIVE_DONATION_STATE_CHANGED',
                error: 'تغيرت حالة المساهمة، حدّث التقرير وحاول مجدداً'
            });
        }
        // The archived receipt stays on disk but leaves the member's documents.
        await client.query(
            `UPDATE documents_metadata SET status = 'deleted'
              WHERE id = $1 AND status = 'active'`,
            [donation.receipt_document_id]
        );
        await client.query('COMMIT');
        transactionOpen = false;

        log.info('Staff-entered initiative contribution deleted before review', {
            donationId,
            initiativeId: donation.initiative_id,
            memberId: donation.member_id,
            deletedBy: req.adminUser.id
        });
        return res.json({ success: true, message: 'تم حذف المساهمة' });
    } catch (error) {
        if (client && transactionOpen) {
            try {
                await client.query('ROLLBACK');
            } catch {
                // The original error remains authoritative.
            }
        }
        log.error('Delete staff initiative contribution error', { error: error.message, code: error.code });
        return res.status(error.code === '23514' ? 409 : 500).json({
            success: false,
            error: 'تعذر حذف المساهمة، يرجى المحاولة مرة أخرى'
        });
    } finally {
        client?.release();
    }
});

// 8. GET NON-CONTRIBUTORS FOR INITIATIVE (Admin Only)
router.get('/:id/non-contributors', authenticateToken, initiativeIdRequired, adminOrCommitteeChair, async (req, res) => {
    try {
        const { id } = req.params;

        log.info('[Non-Contributors] Fetching for initiative ID', { id });

        // Get all active members and all donors for this initiative in parallel
        const [membersResult, donationsResult] = await Promise.all([
            query(
                `SELECT id, member_id, full_name, full_name_en, email, phone, membership_number
                 FROM members
                 WHERE is_active = true AND membership_status = 'active'`
            ),
            query(
                'SELECT member_id FROM initiative_donations WHERE initiative_id = $1',
                [id]
            )
        ]);

        const allMembers = membersResult.rows;
        const donations = donationsResult.rows;

        // Create set of donor member IDs for fast lookup
        const donorIds = new Set(donations.map(d => d.member_id));

        // Filter members who haven't contributed
        const nonContributors = allMembers.filter(member => !donorIds.has(member.id));

        log.info('[Non-Contributors] Statistics', {
            totalActiveMembers: allMembers.length,
            totalDonors: donorIds.size,
            nonContributors: nonContributors.length
        });

        res.json({
            nonContributors,
            stats: {
                totalActiveMembers: allMembers.length,
                totalContributors: donorIds.size,
                totalNonContributors: nonContributors.length,
                contributionRate: allMembers.length > 0
                    ? ((donorIds.size / allMembers.length) * 100).toFixed(2)
                    : '0.00'
            }
        });
    } catch (error) {
        log.error('[Non-Contributors] Error', { error: error.message });
        res.status(500).json({
            error: error.message,
            errorAr: 'خطأ في جلب الأعضاء غير المساهمين'
        });
    }
});

// 8. PUSH NOTIFICATION TO NON-CONTRIBUTORS (Admin Only)
router.post('/:id/notify-non-contributors', authenticateToken, adminOnly, initiativeIdRequired, async (req, res) => {
    try {
        const { id } = req.params;

        log.info('[Notify Non-Contributors] Starting for initiative ID', { id });

        // Get initiative details
        const initResult = await query(
            'SELECT * FROM initiatives WHERE id = $1',
            [id]
        );
        const initiative = initResult.rows[0];

        if (!initiative) {
            return res.status(404).json({
                error: 'Initiative not found',
                errorAr: 'المبادرة غير موجودة'
            });
        }
        const blocked = broadcastBlockedReason(initiative);
        if (blocked) {
            return res.status(400).json(blocked);
        }

        // Get non-contributors using the same logic
        const [membersResult, donationsResult] = await Promise.all([
            query(
                `SELECT id, member_id, full_name, full_name_en, email, phone, membership_number
                 FROM members
                 WHERE is_active = true AND membership_status = 'active'`
            ),
            query(
                'SELECT member_id FROM initiative_donations WHERE initiative_id = $1',
                [id]
            )
        ]);

        const allMembers = membersResult.rows;
        const donations = donationsResult.rows;

        const donorIds = new Set(donations.map(d => d.member_id));
        const nonContributors = allMembers.filter(member => !donorIds.has(member.id));

        log.info('[Notify Non-Contributors] Found non-contributors', { count: nonContributors.length });

        if (nonContributors.length === 0) {
            return res.status(400).json({
                error: 'All active members have already contributed',
                errorAr: 'جميع الأعضاء النشطين قد ساهموا بالفعل'
            });
        }

        const initiativeTitle = initiative.title_ar || initiative.title || 'مبادرة';
        const reminderDay = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(new Date());
        const reminderKey = `initiative-reminder:${initiative.id}:${reminderDay}`;
        const reminderMessage = `تذكير بالمساهمة في مبادرة "${initiativeTitle}". ساهم الآن من تطبيق الصندوق.`;
        const broadcast = await broadcastToMembersSafely({
            keyPrefix: reminderKey,
            title: `تذكير: ${initiativeTitle}`,
            message: reminderMessage,
            summary: reminderMessage,
            type: 'initiative',
            notificationType: 'initiative_reminder',
            eventType: 'initiative_announcement',
            priority: 'high',
            relatedId: initiative.id,
            relatedType: 'initiative',
            actionUrl: `/initiatives/${initiative.id}`,
            icon: '🔔',
            metadata: { initiative_id: initiative.id, broadcast: true, reminder_day: reminderDay },
            memberIds: nonContributors.map(m => m.id),
            sendWhatsApp: req.body?.send_whatsapp === true,
            campaignId: campaignIdFor(null, reminderKey),
            createdBy: req.adminUser.id
        }, { requesterRole: req.adminUser.role });

        // Create ONE notification for admin to track this targeted broadcast
        await query(
            `INSERT INTO notifications
             (user_id, type, priority, title, title_ar, message, message_ar,
              related_id, related_type, icon, action_url, is_read, metadata)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
                req.adminUser.id,
                'initiative_reminder',
                'high',
                `تم إرسال تذكير لـ ${nonContributors.length} عضو غير مساهم`,
                `تم إرسال تذكير لـ ${nonContributors.length} عضو غير مساهم`,
                `تم إرسال تذكير بالمبادرة "${initiative.title_ar || initiative.title}" إلى ${nonContributors.length} عضو لم يساهموا بعد`,
                `تم إرسال تذكير بالمبادرة "${initiative.title_ar || initiative.title}" إلى ${nonContributors.length} عضو لم يساهموا بعد`,
                initiative.id,
                'initiative',
                '🔔',
                `/admin/initiatives/${initiative.id}/report`,
                false,
                JSON.stringify({
                    broadcast_to: nonContributors.length,
                    member_ids: nonContributors.map(m => m.id),
                    initiative_title: initiative.title_ar || initiative.title,
                    notification_type: 'non_contributor_reminder'
                })
            ]
        );

        log.info('[Notify Non-Contributors] Admin notification created successfully');

        res.json({
            message: `تم إرسال تذكير إلى ${nonContributors.length} عضو غير مساهم بنجاح`,
            recipient_count: nonContributors.length,
            inbox_created: broadcast.inbox_created,
            inbox_skipped_reason: broadcast.inbox_skipped_reason,
            whatsapp_requested: broadcast.whatsapp_requested,
            whatsapp_queued: broadcast.whatsapp_queued,
            whatsapp_failed: broadcast.whatsapp_failed,
            whatsapp_skipped_reason: broadcast.whatsapp_skipped_reason,
            contributionRate: allMembers.length > 0
                ? ((donorIds.size / allMembers.length) * 100).toFixed(2)
                : '0.00'
        });
    } catch (error) {
        log.error('[Notify Non-Contributors] Error', { error: error.message });
        res.status(500).json({
            error: error.message,
            errorAr: 'فشل إرسال التذكير'
        });
    }
});

// 9. PUSH NOTIFICATION FOR INITIATIVE (Admin Only)
router.post('/:id/push-notification', authenticateToken, adminOnly, initiativeIdRequired, async (req, res) => {
    try {
        const { id } = req.params;

        log.info('[Push Notification] Starting for initiative ID', { id });

        // Get initiative details
        const initResult = await query(
            'SELECT * FROM initiatives WHERE id = $1',
            [id]
        );
        const initiative = initResult.rows[0];

        if (!initiative) {
            return res.status(404).json({
                error: 'Initiative not found',
                errorAr: 'المبادرة غير موجودة'
            });
        }
        const blocked = broadcastBlockedReason(initiative);
        if (blocked) {
            return res.status(400).json(blocked);
        }

        // Get all active members
        const membersResult = await query(
            `SELECT id, member_id, email, phone, full_name
             FROM members
             WHERE is_active = true AND membership_status = 'active'`
        );
        const members = membersResult.rows;

        log.info('[Push Notification] Found active members', { count: members.length });

        if (!members || members.length === 0) {
            return res.status(400).json({
                error: 'No active members found',
                errorAr: 'لا يوجد أعضاء نشطين'
            });
        }

        const initiativeTitle = initiative.title_ar || initiative.title || 'مبادرة جديدة';
        const initiativeSummary = initiative.description_ar || initiative.description || initiative.description_en || '';
        const broadcast = await broadcastToMembersSafely({
            keyPrefix: `initiative:${initiative.id}`,
            title: initiativeTitle,
            message: shortSummary(initiativeSummary, 500) || 'مبادرة جديدة من صندوق العائلة، اطلع على تفاصيلها في التطبيق.',
            summary: initiativeSummary,
            type: 'initiative',
            notificationType: 'initiative_announcement',
            eventType: 'initiative_announcement',
            priority: 'normal',
            relatedId: initiative.id,
            relatedType: 'initiative',
            actionUrl: `/initiatives/${initiative.id}`,
            icon: '📢',
            metadata: { initiative_id: initiative.id, broadcast: true },
            sendWhatsApp: req.body?.send_whatsapp === true,
            campaignId: campaignIdFor(initiative.id, `initiative:${initiative.id}`),
            createdBy: req.adminUser.id
        }, { requesterRole: req.adminUser.role });

        // Create ONE notification for admin to track this broadcast (no member_id, so no WhatsApp)
        await query(
            `INSERT INTO notifications
             (user_id, type, priority, title, title_ar, message, message_ar,
              related_id, related_type, icon, action_url, is_read, metadata)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
                req.adminUser.id,
                'initiative_broadcast',
                'normal',
                `تم إرسال إشعار لـ ${members.length} عضو`,
                `تم إرسال إشعار لـ ${members.length} عضو`,
                `تم إرسال إشعار بالمبادرة "${initiative.title_ar || initiative.title}" إلى ${members.length} عضو من أعضاء العائلة`,
                `تم إرسال إشعار بالمبادرة "${initiative.title_ar || initiative.title}" إلى ${members.length} عضو من أعضاء العائلة`,
                initiative.id,
                'initiative',
                '📢',
                '/admin/initiatives',
                false,
                JSON.stringify({
                    broadcast_to: members.length,
                    member_ids: members.map(m => m.id),
                    initiative_title: initiative.title_ar || initiative.title
                })
            ]
        );

        log.info('[Push Notification] Admin notification created successfully');

        res.json({
            message: `تم إرسال الإشعار إلى ${members.length} عضو بنجاح`,
            recipient_count: members.length,
            inbox_created: broadcast.inbox_created,
            inbox_skipped_reason: broadcast.inbox_skipped_reason,
            whatsapp_requested: broadcast.whatsapp_requested,
            whatsapp_queued: broadcast.whatsapp_queued,
            whatsapp_failed: broadcast.whatsapp_failed,
            whatsapp_skipped_reason: broadcast.whatsapp_skipped_reason
        });
    } catch (error) {
        log.error('Push notification error', { error: error.message });
        res.status(500).json({
            error: error.message,
            errorAr: 'فشل إرسال الإشعار'
        });
    }
});

// ============================================
// MEMBER ENDPOINTS (Mobile App)
// ============================================

// 7. GET ACTIVE INITIATIVES (Members)
router.get('/active', authenticateToken, async (req, res) => {
    try {
        const result = await query(
            'SELECT * FROM initiatives WHERE status = $1 ORDER BY start_date DESC',
            ['active']
        );

        // Calculate progress for each
        const initiativesWithProgress = result.rows.map(init => ({
            ...init,
            progress_percentage: initiativeProgress(init.current_amount, init.target_amount)
        }));

        res.json({ initiatives: initiativesWithProgress });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 8. GET PREVIOUS INITIATIVES (Members - Completed/Archived)
router.get('/previous', authenticateToken, async (req, res) => {
    try {
        const result = await query(
            'SELECT * FROM initiatives WHERE status = ANY($1) ORDER BY end_date DESC LIMIT 50',
            [['completed']]
        );

        res.json({ initiatives: result.rows });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 9. CONTRIBUTE TO INITIATIVE (Members)
router.post('/:id/contribute', authenticateToken, initiativeIdRequired, (req, res) => {
    return res.status(410).json({
        success: false,
        code: 'LEGACY_INITIATIVE_CONTRIBUTION_RETIRED',
        error: 'تم إيقاف مسار المساهمة القديم. استخدم مسار المبادرات الموثق مع إيصال التحويل.'
    });
});

// 10. GET MY CONTRIBUTIONS (Members)
router.get('/my-contributions', authenticateToken, async (req, res) => {
    try {
        const memberId = req.user?.id;
        const memberResult = await query('SELECT id FROM members WHERE id = $1', [memberId]);
        if (!memberResult.rows[0]) {
            return res.status(400).json({ success: false, error: 'حساب العضو غير مرتبط بسجل أعضاء صالح' });
        }

        const result = await query(
            `SELECT d.*,
                json_build_object(
                    'id', i.id,
                    'title_ar', i.title_ar,
                    'title_en', i.title_en,
                    'status', i.status
                ) AS initiative
             FROM initiative_donations d
             LEFT JOIN initiatives i ON i.id = d.initiative_id
             WHERE d.member_id = $1
             ORDER BY d.created_at DESC`,
            [memberId]
        );

        res.json({ contributions: result.rows });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

export default router;
