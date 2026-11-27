import type { NextRequest } from "next/server";
import { isDemoMode } from "./auth";

export const TEST_COOKIE_NAME = "cod_test";
export const TEST_HEADER_NAME = "x-test-run";

/**
 * Automated runs opt in with a cookie or header while demo mode is on. Rows
 * written in that mode are flagged `is_test` and hidden from operator views
 * until the cleanup script removes them.
 */
export function isTestRequest(request: NextRequest): boolean {
    if (!isDemoMode()) return false;
    return (
        request.headers.get(TEST_HEADER_NAME) === "1" ||
        request.cookies.get(TEST_COOKIE_NAME)?.value === "1"
    );
}