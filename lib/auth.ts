import crypto from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { DemoUser, Role } from "./domain";

export const SESSION_COOKIE_NAME = "cod_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const MIN_SECRET_LENGTH = 32;

export type SessionUser = {
  userId: string;
  role: Role;
  name: string;
  initials: string;
  exp: number;
};

/**
 * Demo identity switching is a local evaluation tool. It is enabled by default
 * outside production and must be opted into explicitly in production via
 * DEMO_MODE=true. When it is off, /api/auth/session refuses to mint tokens.
 */
export function isDemoMode(): boolean {
  const flag = process.env.DEMO_MODE ?? process.env.NEXT_PUBLIC_DEMO_MODE;
  if (flag === "false") return false;
  if (flag === "true") return true;
  return process.env.NODE_ENV !== "production";
}

let warnedAboutDevSecret = false;

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= MIN_SECRET_LENGTH) return configured;

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      `SESSION_SECRET must be configured with at least ${MIN_SECRET_LENGTH} characters in production.`
    );
  }

  if (configured) {
    if (!warnedAboutDevSecret) {
      console.warn(
        `[auth] SESSION_SECRET is shorter than ${MIN_SECRET_LENGTH} characters; using the development fallback.`
      );
      warnedAboutDevSecret = true;
    }
    return configured;
  }

  if (!warnedAboutDevSecret) {
    console.warn(
      "[auth] SESSION_SECRET is not set; deriving a development-only secret from DATABASE_URL. Set SESSION_SECRET before deploying."
    );
    warnedAboutDevSecret = true;
  }

  return crypto
    .createHash("sha256")
    .update(`cod-master-dev-secret:${process.env.DATABASE_URL ?? "no-database"}`)
    .digest("hex");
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
    secure: process.env.NODE_ENV === "production",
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
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0
  });
  return response;
}
