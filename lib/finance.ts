import type { ReconciledPayout } from "./reconciliation";

/**
 * Courier statement import.
 *
 * Statements arrive from different couriers with different column names, so the
 * parser accepts a small, documented set of headers and converts every amount
 * to integer minor units with string arithmetic (never floating point).
 */

export const STATEMENT_LIMITS = {
    rows: 500,
    waybill: 64,
    payoutRef: 64,
    amountMinor: 1_000_000_000
} as const;

export type StatementRow = {
    payoutRef: string;
    waybill: string;
    orderRef: string | null;
    courier: string | null;
    grossMinor: number;
    deductionMinor: number;
    netMinor: number;
    collectedAt: string | null;
};

export type StatementImport = {
    batchRef: string;
    rows: StatementRow[];
};

const WAYBILL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{2,63}$/;

/**
 * Parses "12,900.50", "Rs 12900.5" or "12900" into integer cents. Rejects
 * anything that is not a plain decimal amount so a malformed statement cannot
 * silently settle the wrong figure.
 */
export function moneyToMinor(value: unknown): number | null {
    if (typeof value === "number") {
        if (!Number.isFinite(value)) return null;
        const rounded = Math.round(value * 100);
        return Number.isSafeInteger(rounded) ? rounded : null;
    }
    if (typeof value !== "string") return null;
    const cleaned = value.trim().replace(/^(rs\.?|lkr)\s*/i, "").replace(/,/g, "");
    if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
    const [whole, fraction = ""] = cleaned.split(".");
    const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    return Number.isSafeInteger(minor) ? minor : null;
}

export function minorToDecimalString(minor: number): string {
    const safe = Math.trunc(Math.abs(minor));
    const sign = minor < 0 ? "-" : "";
    return `${sign}${Math.floor(safe / 100)}.${String(safe % 100).padStart(2, "0")}`;
}

const HEADER_ALIASES: Record<string, keyof StatementRow> = {
    waybill: "waybill",
    "tracking number": "waybill",
    "tracking reference": "waybill",
    "payout ref": "payoutRef",
    "payout reference": "payoutRef",
    "statement ref": "payoutRef",
    payoutref: "payoutRef",
    "order ref": "orderRef",
    "order reference": "orderRef",
    orderref: "orderRef",
    courier: "courier",
    "collected amount": "grossMinor",
    gross: "grossMinor",
    "courier fee": "deductionMinor",
    deduction: "deductionMinor",
    "net paid": "netMinor",
    net: "netMinor",
    "collected at": "collectedAt",
    date: "collectedAt"
};

function normaliseHeader(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function splitCsvLine(line: string): string[] {
    const cells: string[] = [];
    let current = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (char === '"') {
            if (quoted && line[index + 1] === '"') {
                current += '"';
                index += 1;
            } else {
                quoted = !quoted;
            }
        } else if (char === "," && !quoted) {
            cells.push(current.trim());
            current = "";
        } else {
            current += char;
        }
    }
    cells.push(current.trim());
    return cells;
}

export function parseStatementCsv(
    text: string,
    fallbackRef = "IMPORT"
): { ok: true; rows: StatementRow[] } | { ok: false; error: string } {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
    if (lines.length < 2) {
        return { ok: false, error: "Paste a header row and at least one statement row." };
    }

    const headers = splitCsvLine(lines[0]).map(normaliseHeader);
    const mapped = headers.map((header) => HEADER_ALIASES[header] ?? null);
    if (!mapped.includes("waybill") || !mapped.includes("netMinor")) {
        return {
            ok: false,
            error: "The first row must name at least a waybill and a net amount column."
        };
    }

    const raw: Array<Record<string, unknown>> = [];
    for (const line of lines.slice(1)) {
        const cells = splitCsvLine(line);
        const record: Record<string, unknown> = {};
        mapped.forEach((key, index) => {
            if (key) record[key] = cells[index] ?? "";
        });
        if (record.waybill || record.payoutRef || record.grossMinor) raw.push(record);
    }

    return validateStatementRows(raw, fallbackRef);
}

export function validateStatementRows(
    input: unknown,
    fallbackRef = "IMPORT"
): { ok: true; rows: StatementRow[] } | { ok: false; error: string } {
    if (!Array.isArray(input) || input.length === 0) {
        return { ok: false, error: "A statement must contain at least one row." };
    }
    if (input.length > STATEMENT_LIMITS.rows) {
        return { ok: false, error: `A statement may contain at most ${STATEMENT_LIMITS.rows} rows per import.` };
    }

    const rows: StatementRow[] = [];
    for (let index = 0; index < input.length; index += 1) {
        const entry = input[index];
        const line = index + 2;
        if (!entry || typeof entry !== "object") {
            return { ok: false, error: `Row ${line} is not a valid statement row.` };
        }
        const raw = entry as Record<string, unknown>;

        if (typeof raw.waybill !== "string" || !WAYBILL_PATTERN.test(raw.waybill.trim())) {
            return { ok: false, error: `Row ${line}: waybill is missing or malformed.` };
        }
        const waybill = raw.waybill.trim();

        const grossMinor = moneyToMinor(raw.grossMinor);
        const deductionMinor = raw.deductionMinor === undefined ? 0 : moneyToMinor(raw.deductionMinor);
        const netMinor = moneyToMinor(raw.netMinor);
        if (grossMinor === null || deductionMinor === null || netMinor === null) {
            return { ok: false, error: `Row ${line}: amounts must be plain decimal LKR values.` };
        }
        if (
            grossMinor < 0 ||
            deductionMinor < 0 ||
            netMinor < 0 ||
            grossMinor > STATEMENT_LIMITS.amountMinor ||
            deductionMinor > STATEMENT_LIMITS.amountMinor ||
            netMinor > STATEMENT_LIMITS.amountMinor
        ) {
            return { ok: false, error: `Row ${line}: amounts must be between 0 and 10,000,000.00.` };
        }

        const payoutRef =
            typeof raw.payoutRef === "string" && raw.payoutRef.trim().length > 0
                ? raw.payoutRef.trim()
                : fallbackRef;
        if (payoutRef.length > STATEMENT_LIMITS.payoutRef) {
            return { ok: false, error: `Row ${line}: statement reference is too long.` };
        }

        const orderRef =
            typeof raw.orderRef === "string" && raw.orderRef.trim().length > 0
                ? raw.orderRef.trim()
                : null;
        const courier =
            typeof raw.courier === "string" && raw.courier.trim().length > 0
                ? raw.courier.trim().slice(0, 80)
                : null;
        const collectedAt =
            typeof raw.collectedAt === "string" && raw.collectedAt.trim().length > 0
                ? raw.collectedAt.trim()
                : null;
        if (collectedAt && Number.isNaN(new Date(collectedAt).getTime())) {
            return { ok: false, error: `Row ${line}: collection date is not a valid date.` };
        }

        rows.push({
            payoutRef,
            waybill,
            orderRef,
            courier,
            grossMinor,
            deductionMinor,
            netMinor,
            collectedAt
        });
    }

    return { ok: true, rows };
}

/**
 * Cash that may be counted as verified settled money.
 *
 * A matched row is verified by construction. An exception row is only verified
 * once a finance user has resolved it with a note; shortfalls, duplicates and
 * unmatched rows stay outside settled cash until then.
 */
export function verifiedSettledMinor(
    rows: ReconciledPayout[],
    resolvedPayoutIds: ReadonlySet<string>
): number {
    let total = 0;
    for (const row of rows) {
        if (row.status === "MATCHED" || resolvedPayoutIds.has(row.id)) {
            total += row.netMinor;
        }
    }
    return total;
}

/** Statement export keeps the same column names the importer accepts. */
export function statementToCsv(
    rows: Array<{
        waybill: string;
        payoutRef: string;
        orderRef: string | null;
        grossMinor: number;
        deductionMinor: number;
        netMinor: number;
        status: string;
        resolutionState: string;
    }>
): string {
    const header = "waybill,payoutRef,orderRef,gross,deduction,net,status,resolution";
    const body = rows.map((row) =>
        [
            row.waybill,
            row.payoutRef,
            row.orderRef ?? "",
            minorToDecimalString(row.grossMinor),
            minorToDecimalString(row.deductionMinor),
            minorToDecimalString(row.netMinor),
            row.status,
            row.resolutionState
        ]
            .map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
            .join(",")
    );
    return [header, ...body].join("\n");
}
