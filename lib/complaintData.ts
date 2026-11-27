/**
 * Server-side complaint reads and writes shared by the route handlers.
 *
 * Every read is scoped to the session: a buyer sees only the complaints filed
 * against their own orders, a merchant sees their store, and an administrator
 * sees everything. Row access and action rights are derived centrally so a new
 * endpoint cannot forget one of them.
 */
import type { SessionUser } from "./auth";
import {
    complaintAccess,
    type ComplaintAccess,
    type ComplaintState,
    type Responsibility
} from "./complaints";
import { isOpenComplaintState } from "./complaints";
import type {
    Complaint,
    ComplaintAppeal,
    ComplaintEvent,
    ComplaintEvidence,
    ComplaintMessage
} from "./domain";
import { assistComplaint } from "./triage";
import { DEMO_STORE_SLUG } from "./notify";

export type Queryable = {
    query: <T extends Record<string, unknown> = Record<string, unknown>>(
        text: string,
        values?: unknown[]
    ) => Promise<{ rows: T[]; rowCount: number | null }>;
};

export type ComplaintRow = {
    case_id: string;
    display_reference: string;
    subject: string;
    state: ComplaintState;
    remark: string;
    severity: string;
    reporter_role: "buyer" | "seller" | "system";
    reporter_ref: string | null;
    complaint_category: string | null;
    desired_outcome: string | null;
    responsibility: Responsibility | null;
    resolution_summary: string | null;
    evidence_count: number;
    message_count: number;
    version: number;
    created_at: string;
    updated_at: string;
    last_activity_at: string;
    is_test: boolean;
    has_open_appeal: boolean;
    order_ref: string;
    order_state: string;
    buyer_name: string;
    buyer_ref: string | null;
    store_name: string;
    store_slug: string;
};

export const COMPLAINT_SELECT = `
    SELECT
      c.id AS case_id,
      c.display_reference,
      c.subject,
      c.state,
      c.remark,
      c.severity,
      c.reporter_role,
      c.reporter_ref,
      c.complaint_category,
      c.desired_outcome,
      c.responsibility,
      c.resolution_summary,
      c.version,
      c.created_at,
      c.updated_at,
      c.last_activity_at,
      c.is_test,
      o.display_reference AS order_ref,
      o.state AS order_state,
      u.display_name AS buyer_name,
      u.external_ref AS buyer_ref,
      s.name AS store_name,
      s.slug AS store_slug,
      (SELECT count(*)::int FROM complaint_messages m WHERE m.case_id = c.id) AS message_count,
      (SELECT count(*)::int FROM complaint_evidence e WHERE e.case_id = c.id) AS evidence_count,
      EXISTS (
        SELECT 1 FROM complaint_appeals a WHERE a.case_id = c.id AND a.state = 'OPEN'
      ) AS has_open_appeal
    FROM cases c
    JOIN orders o ON o.id = c.order_id
    JOIN users u ON u.id = o.buyer_id
    JOIN stores s ON s.id = o.store_id
`;

export function isComplaintParty(row: ComplaintRow, user: SessionUser): boolean {
    if (user.role === "buyer") return row.buyer_ref === user.userId;
    if (user.role === "merchant") return row.store_slug === DEMO_STORE_SLUG;
    return false;
}

export function accessFor(row: ComplaintRow, user: SessionUser): ComplaintAccess {
    return complaintAccess({
        role: user.role,
        isParty: isComplaintParty(row, user),
        state: row.state,
        reporterRole: row.reporter_role,
        hasOpenAppeal: row.has_open_appeal
    });
}

/** Role token used for messages and events written by this session. */
export function actorRoleFor(user: SessionUser): "buyer" | "seller" | "admin" {
    if (user.role === "buyer") return "buyer";
    if (user.role === "merchant") return "seller";
    return "admin";
}

export function actorNameFor(user: SessionUser, row: Pick<ComplaintRow, "buyer_name" | "store_name">): string {
    if (user.role === "buyer") return row.buyer_name;
    if (user.role === "merchant") return `${row.store_name} (seller)`;
    return "Platform review";
}

export function publicComplaint(row: ComplaintRow): Complaint {
    return {
        id: row.display_reference,
        orderId: row.order_ref,
        orderState: row.order_state as Complaint["orderState"],
        subject: row.subject,
        state: row.state,
        buyer: row.buyer_name,
        buyerRef: row.buyer_ref,
        storeName: row.store_name,
        reporterRole: row.reporter_role,
        reporterName: row.reporter_role === "buyer" ? row.buyer_name : row.store_name,
        complaintCategory: (row.complaint_category as Complaint["complaintCategory"]) ?? null,
        desiredOutcome: (row.desired_outcome as Complaint["desiredOutcome"]) ?? null,
        severity: row.severity as Complaint["severity"],
        remark: row.remark,
        evidenceCount: Number(row.evidence_count),
        messageCount: Number(row.message_count),
        responsibility: row.responsibility,
        resolutionSummary: row.resolution_summary,
        hasOpenAppeal: row.has_open_appeal,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastActivityAt: row.last_activity_at,
        version: Number(row.version),
        isTest: row.is_test
    };
}

export async function appendComplaintEvent(
    client: Queryable,
    input: {
        caseId: string;
        eventType: string;
        actorRole: string;
        actorRef: string;
        summary: string;
        details?: Record<string, unknown>;
    }
): Promise<void> {
    await client.query(
        `
        INSERT INTO complaint_events (case_id, event_type, actor_role, actor_ref, summary, details)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb)
        `,
        [
            input.caseId,
            input.eventType,
            input.actorRole,
            input.actorRef,
            input.summary,
            JSON.stringify(input.details ?? {})
        ]
    );
}

export async function findComplaintRow(
    client: Queryable,
    displayReference: string
): Promise<ComplaintRow | null> {
    const res = await client.query(`${COMPLAINT_SELECT} WHERE c.display_reference = $1 LIMIT 1`, [
        displayReference
    ]);
    return (res.rows[0] as ComplaintRow | undefined) ?? null;
}

/** Loads the whole thread and derives the advisory assistance for reviewers. */
export async function loadComplaintDetail(
    client: Queryable,
    row: ComplaintRow
): Promise<{
    messages: ComplaintMessage[];
    evidence: ComplaintEvidence[];
    events: ComplaintEvent[];
    appeals: ComplaintAppeal[];
}> {
    const caseId = row.case_id;

    const messageRes = await client.query(
        `
        SELECT
          m.id, m.author_role, m.body, m.created_at,
          CASE m.author_role
            WHEN 'buyer' THEN COALESCE(u.display_name, 'Buyer')
            WHEN 'seller' THEN s.name
            WHEN 'admin' THEN 'Platform review'
            ELSE 'System'
          END AS author_name
        FROM complaint_messages m
        JOIN cases c ON c.id = m.case_id
        JOIN orders o ON o.id = c.order_id
        JOIN stores s ON s.id = o.store_id
        LEFT JOIN users u ON m.author_role = 'buyer' AND (u.external_ref = m.author_ref OR u.id::text = m.author_ref)
        WHERE m.case_id = $1
        ORDER BY m.created_at ASC
        `,
        [caseId]
    );

    const evidenceRes = await client.query(
        `
        SELECT
          e.id, e.file_name, e.content_type, e.byte_size, e.uploaded_by_role, e.created_at,
          CASE e.uploaded_by_role
            WHEN 'buyer' THEN COALESCE(u.display_name, 'Buyer')
            WHEN 'seller' THEN s.name
            WHEN 'admin' THEN 'Platform review'
            ELSE 'System'
          END AS uploaded_by_name
        FROM complaint_evidence e
        JOIN cases c ON c.id = e.case_id
        JOIN orders o ON o.id = c.order_id
        JOIN stores s ON s.id = o.store_id
        LEFT JOIN users u ON e.uploaded_by_role = 'buyer' AND (u.external_ref = e.uploaded_by_ref OR u.id::text = e.uploaded_by_ref)
        WHERE e.case_id = $1
        ORDER BY e.created_at ASC
        `,
        [caseId]
    );

    const eventRes = await client.query(
        `
        SELECT
          v.id, v.event_type, v.actor_role, v.summary, v.created_at,
          CASE v.actor_role
            WHEN 'buyer' THEN COALESCE(u.display_name, 'Buyer')
            WHEN 'seller' THEN s.name
            WHEN 'admin' THEN 'Platform review'
            ELSE 'System'
          END AS actor_name
        FROM complaint_events v
        JOIN cases c ON c.id = v.case_id
        JOIN orders o ON o.id = c.order_id
        JOIN stores s ON s.id = o.store_id
        LEFT JOIN users u ON v.actor_role = 'buyer' AND (u.external_ref = v.actor_ref OR u.id::text = v.actor_ref)
        WHERE v.case_id = $1
        ORDER BY v.created_at ASC
        `,
        [caseId]
    );

    const appealRes = await client.query(
        `
        SELECT
          a.id, a.appellant_role, a.reason, a.state, a.decision_note, a.decided_at, a.created_at,
          CASE a.appellant_role
            WHEN 'buyer' THEN COALESCE(u.display_name, 'Buyer')
            ELSE s.name
          END AS appellant_name
        FROM complaint_appeals a
        JOIN cases c ON c.id = a.case_id
        JOIN orders o ON o.id = c.order_id
        JOIN stores s ON s.id = o.store_id
        LEFT JOIN users u ON a.appellant_role = 'buyer' AND (u.external_ref = a.appellant_ref OR u.id::text = a.appellant_ref)
        WHERE a.case_id = $1
        ORDER BY a.created_at ASC
        `,
        [caseId]
    );

    const evidence = evidenceRes.rows.map((item) => ({
        id: item.id as string,
        fileName: item.file_name as string,
        contentType: item.content_type as string,
        byteSize: Number(item.byte_size),
        uploadedByRole: item.uploaded_by_role as ComplaintEvidence["uploadedByRole"],
        uploadedByName: item.uploaded_by_name as string,
        createdAt: item.created_at as string,
        url: `/api/complaints/${row.display_reference}/evidence/${item.id}`
    }));

    const messages = messageRes.rows.map((item) => ({
        id: item.id as string,
        authorRole: item.author_role as ComplaintMessage["authorRole"],
        authorName: item.author_name as string,
        body: item.body as string,
        createdAt: item.created_at as string,
        evidence: evidence.filter(() => false)
    }));

    return {
        messages,
        evidence,
        events: eventRes.rows.map((item) => ({
            id: item.id as string,
            eventType: item.event_type as string,
            actorRole: item.actor_role as string,
            actorName: item.actor_name as string,
            summary: item.summary as string,
            createdAt: item.created_at as string
        })),
        appeals: appealRes.rows.map((item) => ({
            id: item.id as string,
            appellantRole: item.appellant_role as ComplaintAppeal["appellantRole"],
            appellantName: item.appellant_name as string,
            reason: item.reason as string,
            state: item.state as ComplaintAppeal["state"],
            decisionNote: (item.decision_note as string | null) ?? null,
            decidedAt: (item.decided_at as string | null) ?? null,
            createdAt: item.created_at as string
        }))
    };
}

export function buildAssist(
    row: ComplaintRow,
    thread: { messages: ComplaintMessage[]; evidence: ComplaintEvidence[] }
) {
    const text = [row.remark, ...thread.messages.map((message) => message.body)].join("\n");
    const hasCounterResponse = thread.messages.some(
        (message) => message.authorRole !== row.reporter_role
    );
    return assistComplaint({
        text,
        messageCount: thread.messages.length,
        evidenceTypes: thread.evidence.map((item) => item.contentType),
        hasCounterResponse,
        orderState: row.order_state
    });
}

export function isOpenState(state: string): boolean {
    return isOpenComplaintState(state);
}

export type AuthorizedComplaint =
    | { ok: true; row: ComplaintRow; access: ComplaintAccess }
    | { ok: false; status: number; error: string };

/** Loads a complaint and refuses anyone who is not a party or an admin. */
export async function authorizeComplaint(
    client: Queryable,
    displayReference: string,
    user: SessionUser
): Promise<AuthorizedComplaint> {
    const row = await findComplaintRow(client, displayReference);
    if (!row) {
        return { ok: false, status: 404, error: `Complaint '${displayReference}' was not found.` };
    }
    const access = accessFor(row, user);
    if (!access.canView) {
        return { ok: false, status: 403, error: "You do not have access to this complaint." };
    }
    return { ok: true, row, access };
}