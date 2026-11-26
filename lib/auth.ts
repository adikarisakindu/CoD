import crypto from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { DemoUser, Role } from "./domain";

export const SESSION_COOKIE_NAME = "cod_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export type SessionUser = {
  userId: string;
  role: Role;
  name: string;
  initials: string;
  exp: number;
};

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || "cod-master-local-dev-secret-change-me";
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function decodeBase64Url(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac("sha256", getSessionSecret()).update(payloadB64).digest("base64url");
}

export function createSessionToken(user: DemoUser): string {
  const payload: SessionUser = {
    userId: user.id,
    role: user.role,
    name: user.name,
    initials: user.initials,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
  };
  const payloadB64 = encodeBase64Url(JSON.stringify(payload));
  const signature = signPayload(payloadB64);
  return `${payloadB64}.${signature}`;
}

export function verifySessionToken(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  const expectedSig = signPayload(payloadB64);

  const providedBuf = Buffer.from(providedSig);
  const expectedBuf = Buffer.from(expectedSig);
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(decodeBase64Url(payloadB64)) as Partial<SessionUser>;
    if (
      typeof parsed.userId !== "string" ||
      typeof parsed.role !== "string" ||
      typeof parsed.name !== "string" ||
      typeof parsed.initials !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (!["merchant", "buyer", "finance", "admin"].includes(parsed.role)) {
      return null;
    }
    return parsed as SessionUser;
  } catch {
    return null;
  }
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(rawToken);
}

export async function requireSession(
  allowedRoles?: Role[]
): Promise<{ ok: true; user: SessionUser } | { ok: false; response: NextResponse }> {
  const user = await getSessionUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Authentication required. Please select a session identity." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      )
    };
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: `Role '${user.role}' is not permitted to perform this action.` },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      )
    };
  }

  return { ok: true, user };
}

export function attachSessionCookie(response: NextResponse, user: DemoUser): NextResponse {
  const token = createSessionToken(user);
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS
  });
  return response;
}

export function clearSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0
  });
  return response;
}
