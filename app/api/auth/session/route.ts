import { NextResponse } from "next/server";
import { attachSessionCookie, clearSessionCookie, getSessionUser } from "@/lib/auth";
import { demoUsers } from "@/lib/demo";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json(
      { ok: true, user: null },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const matched = demoUsers.find((item) => item.id === session.userId) ?? null;
  return NextResponse.json(
    { ok: true, user: matched },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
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
      { ok: true, user },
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
