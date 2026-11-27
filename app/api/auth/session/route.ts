import { NextResponse } from "next/server";
import {
  attachSessionCookie,
  clearSessionCookie,
  getSessionUser,
  isDemoMode
} from "@/lib/auth";
import { demoUsers } from "@/lib/demo";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/session
 * Reports the current identity plus whether demo switching is available, so the
 * client never renders an escalation control that the server would reject.
 */
export async function GET() {
  const demoMode = isDemoMode();
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: true, user: null, demoMode },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const matched = demoUsers.find((item) => item.id === session.userId) ?? null;
  return NextResponse.json(
    { ok: true, user: matched, demoMode },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * POST /api/auth/session
 * Demo-only identity selector. In production (DEMO_MODE unset or false) this
 * endpoint refuses to mint a session, so a visitor can never pick the admin
 * role for themselves.
 */
export async function POST(request: Request) {
  if (!isDemoMode()) {
    return NextResponse.json(
      {
        ok: false,
        error: "Demo identity switching is disabled. Sign in with an organisation account."
      },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const body = (await request.json()) as { userId?: string };
    const user = demoUsers.find((item) => item.id === body.userId);
    if (!user) {
      return NextResponse.json(
        { ok: false, error: "Invalid demo identity." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const response = NextResponse.json(
      { ok: true, user, demoMode: true },
      { headers: { "Cache-Control": "no-store" } }
    );
    return attachSessionCookie(response, user);
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid session request." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function DELETE() {
  const response = NextResponse.json(
    { ok: true, user: null },
    { headers: { "Cache-Control": "no-store" } }
  );
  return clearSessionCookie(response);
}
