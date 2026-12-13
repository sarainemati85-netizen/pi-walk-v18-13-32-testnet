
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const APP_STUDIO_LOGIN_URL =
  "https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login";

const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MAX_BODY_BYTES = 16 * 1024;

const ALLOWED_ORIGINS = new Set([
  "https://sarainemati85-netizen.github.io",
]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SESSION_SECRET = Deno.env.get("PIWALK_SESSION_SECRET") ?? "";

const supabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  : null;

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
  headers: HeadersInit = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization, apikey, x-client-info, content-type",
    "Access-Control-Max-Age": "86400",
  });

  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }

  return headers;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);

  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function encodeJson(value: unknown): string {
  return base64UrlEncode(encoder.encode(JSON.stringify(value)));
}

async function getSigningKey(): Promise<CryptoKey> {
  if (SESSION_SECRET.length < 32) {
    throw new Error("PIWALK_SESSION_SECRET must be at least 32 characters");
  }

  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function createSessionToken(
  uid: string,
  username: string,
): Promise<{ token: string; expiresAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + SESSION_TTL_SECONDS;

  const header = encodeJson({ alg: "HS256", typ: "JWT" });
  const payload = encodeJson({
    sub: uid,
    username,
    iss: "pi-walk",
    aud: "pi-walk-session",
    iat: now,
    exp: expiresAt,
  });

  const unsigned = `${header}.${payload}`;
  const key = await getSigningKey();

  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(unsigned)),
  );

  return {
    token: `${unsigned}.${base64UrlEncode(signature)}`,
    expiresAt,
  };
}

async function verifySessionToken(token: string): Promise<{
  uid: string;
  username: string;
  exp: number;
}> {
  if (typeof token !== "string" || token.length > 4096) {
    throw new Error("Invalid session token");
  }

  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid session token");

  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  const header = JSON.parse(
    decoder.decode(base64UrlDecode(encodedHeader)),
  );

  if (header.alg !== "HS256" || header.typ !== "JWT") {
    throw new Error("Unsupported session token");
  }

  const key = await getSigningKey();
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    base64UrlDecode(encodedSignature),
    encoder.encode(`${encodedHeader}.${encodedPayload}`),
  );

  if (!valid) throw new Error("Invalid session signature");

  const payload = JSON.parse(
    decoder.decode(base64UrlDecode(encodedPayload)),
  );

  const now = Math.floor(Date.now() / 1000);

  if (
    typeof payload.sub !== "string" ||
    !payload.sub ||
    typeof payload.username !== "string" ||
    !payload.username ||
    payload.iss !== "pi-walk" ||
    payload.aud !== "pi-walk-session" ||
    typeof payload.exp !== "number" ||
    payload.exp <= now
  ) {
    throw new Error("Session expired or invalid");
  }

  return {
    uid: payload.sub,
    username: payload.username,
    exp: payload.exp,
  };
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const contentLength = Number(req.headers.get("content-length") ?? "0");

  if (contentLength > MAX_BODY_BYTES) {
    throw new Error("Request body too large");
  }

  const raw = await req.text();

  if (encoder.encode(raw).length > MAX_BODY_BYTES) {
    throw new Error("Request body too large");
  }

  let body: unknown;

  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error("Invalid JSON body");
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Invalid request body");
  }

  return body as Record<string, unknown>;
}

async function savePioneerProfile(
  uid: string,
  username: string,
): Promise<{ piUid: string; piUsername: string; pwcWalletId: string | null }> {
  if (!supabase) throw new Error("Supabase configuration is missing");

  // pwc_wallet_id is deliberately omitted.
  // On conflict, the existing wallet ID must remain unchanged.
  const { data, error } = await supabase
    .from("pioneer_profiles")
    .upsert(
      {
        pi_uid: uid,
        pi_username: username,
        updated_at: new Date().toISOString(),
      },
      {
        onConflict: "pi_uid",
        ignoreDuplicates: false,
      },
    )
    .select("pi_uid, pi_username, pwc_wallet_id")
    .single();

  if (error || !data) {
    throw new Error("Could not save Pioneer profile");
  }

  return {
    piUid: data.pi_uid,
    piUsername: data.pi_username,
    pwcWalletId: data.pwc_wallet_id ?? null,
  };
}

async function verifyExistingSession(
  sessionToken: string,
) {
  const session = await verifySessionToken(sessionToken);

  if (!supabase) throw new Error("Supabase configuration is missing");

  const { data, error } = await supabase
    .from("pioneer_profiles")
    .select("pi_uid, pi_username, pwc_wallet_id")
    .eq("pi_uid", session.uid)
    .maybeSingle();

  if (error || !data) {
    throw new Error("Pioneer profile not found");
  }

  return {
    ok: true,
    user: {
      uid: data.pi_uid,
      username: data.pi_username,
    },
    profile: {
      piUid: data.pi_uid,
      piUsername: data.pi_username,
      pwcWalletId: data.pwc_wallet_id ?? null,
    },
    expiresAt: session.exp,
  };
}

async function loginWithPiAccessToken(accessToken: string) {
  if (!supabase) throw new Error("Supabase configuration is missing");

  if (
    typeof accessToken !== "string" ||
    accessToken.length < 10 ||
    accessToken.length > 8192
  ) {
    throw new Error("Invalid Pi access token");
  }

  // The Pi access token is exchanged with App Studio.
  // Do not call api.minepi.com/v2/me from this function.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  let appStudioResponse: Response;

  try {
    appStudioResponse = await fetch(APP_STUDIO_LOGIN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify({ accessToken }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("App Studio authentication timed out");
    }

    throw new Error("Could not connect to App Studio");
  } finally {
    clearTimeout(timeout);
  }

  if (!appStudioResponse.ok) {
    // Do not expose upstream response bodies or tokens to the browser.
    if (appStudioResponse.status === 401 ||
        appStudioResponse.status === 403) {
      throw new Error("App Studio could not verify the Pi access token");
    }

    throw new Error("App Studio authentication failed");
  }

  let result: any;

  try {
    result = await appStudioResponse.json();
  } catch {
    throw new Error("Invalid response from App Studio");
  }

  const verifiedUid = result?.user?.uid;
  const verifiedUsername = result?.user?.username;
  const appStudioSessionToken = result?.sessionToken;

  if (
    typeof appStudioSessionToken !== "string" ||
    !appStudioSessionToken ||
    typeof verifiedUid !== "string" ||
    !verifiedUid ||
    typeof verifiedUsername !== "string" ||
    !verifiedUsername
  ) {
    throw new Error("App Studio returned incomplete verification data");
  }

  // Only App Studio's returned identity is trusted.
  // Browser-supplied uid and username are never used.
  const profile = await savePioneerProfile(
    verifiedUid,
    verifiedUsername,
  );

  const session = await createSessionToken(
    profile.piUid,
    profile.piUsername,
  );

  // The App Studio sessionToken is intentionally not returned to the browser.
  return {
    ok: true,
    user: {
      uid: profile.piUid,
      username: profile.piUsername,
    },
    profile,
    sessionToken: session.token,
    expiresAt: session.expiresAt,
  };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  const cors = corsHeaders(origin);

  if (req.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ error: "Origin not allowed" }, 403);
    }

    return new Response(null, {
      status: 204,
      headers: cors,
    });
  }

  if (req.method !== "POST") {
    return jsonResponse(
      { error: "Method not allowed" },
      405,
      cors,
    );
  }

  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return jsonResponse({ error: "Origin not allowed" }, 403);
  }

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SESSION_SECRET) {
      return jsonResponse(
        { error: "Server configuration is incomplete" },
        500,
        cors,
      );
    }

    const body = await readJsonBody(req);

    if (body.action === "verify-session") {
      if (typeof body.sessionToken !== "string") {
        return jsonResponse(
          { error: "Session token is required" },
          400,
          cors,
        );
      }

      const result = await verifyExistingSession(body.sessionToken);
      return jsonResponse(result, 200, cors);
    }

    if (typeof body.accessToken !== "string") {
      return jsonResponse(
        { error: "Pi access token is required" },
        400,
        cors,
      );
    }

    const result = await loginWithPiAccessToken(body.accessToken);
    return jsonResponse(result, 200, cors);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Authentication failed";

    const status =
      message.includes("required") ||
      message.includes("Invalid") ||
      message.includes("too large")
        ? 400
        : message.includes("expired") ||
            message.includes("signature")
          ? 401
          : 500;

    return jsonResponse(
      { error: message },
      status,
      cors,
    );
  }
});
