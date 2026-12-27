import { CORS_HEADERS } from "#veta/http";

const POST_TIMEOUT_MS = 15_000;
export const LONG_POST_TIMEOUT_MS = 60_000;
const GET_PUT_TIMEOUT_MS = 8_000;
const FORWARDED_COOKIES: readonly string[] = ["veta_oidc_state"];

export function forwardedCookieHeader(req: Request): string | null {
  const forwarded = (req.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => FORWARDED_COOKIES.includes(part.split("=")[0]));
  return forwarded.length > 0 ? forwarded.join("; ") : null;
}

// Who is calling, for services that log sign-ins (scripted guest sign-ins, #1574).
const CLIENT_HEADERS: readonly string[] = ["user-agent", "cf-connecting-ip", "x-forwarded-for"];

export function clientHeaders(req: Request): Record<string, string> {
  return Object.fromEntries(
    CLIENT_HEADERS.flatMap((name) => {
      const value = req.headers.get(name);
      return value ? [[name, value]] : [];
    })
  );
}

export async function proxyPost(
  internalUrl: string,
  req: Request,
  presetBody?: string,
  timeoutMs: number = POST_TIMEOUT_MS,
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  try {
    const body = presetBody ?? (await req.text());
    const cookie = forwardedCookieHeader(req);
    const res = await fetch(internalUrl, {
      method: "POST",
      headers: {
        ...clientHeaders(req),
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
        ...extraHeaders,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const resBody = await res.arrayBuffer();
    const headers: Record<string, string> = {
      "Content-Type": res.headers.get("Content-Type") ?? "application/json",
      ...CORS_HEADERS,
    };
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) headers["Set-Cookie"] = setCookie;
    return new Response(resBody, { status: res.status, headers });
  } catch (err) {
    return badGateway(err as Error);
  }
}

export async function proxyPut(
  internalUrl: string,
  req: Request,
  presetBody?: string,
  extraHeaders: Record<string, string> = {}
): Promise<Response> {
  try {
    const body = presetBody ?? (await req.text());
    const res = await fetch(internalUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...extraHeaders },
      body,
      signal: AbortSignal.timeout(GET_PUT_TIMEOUT_MS),
    });
    const resBody = await res.arrayBuffer();
    return new Response(resBody, {
      status: res.status,
      headers: {
        "Content-Type": res.headers.get("Content-Type") ?? "application/json",
        ...CORS_HEADERS,
      },
    });
  } catch (err) {
    return badGateway(err as Error);
  }
}

export async function proxyGet(
  internalUrl: string,
  req: Request,
  search?: string,
  headers: Record<string, string> = {}
): Promise<Response> {
  const target = new URL(internalUrl);
  target.search = search ?? new URL(req.url).search;
  try {
    const res = await fetch(target.toString(), {
      method: req.method,
      headers,
      signal: AbortSignal.timeout(GET_PUT_TIMEOUT_MS),
    });
    const body = await res.arrayBuffer();
    return new Response(body, {
      status: res.status,
      headers: {
        "Content-Type": res.headers.get("Content-Type") ?? "application/json",
        ...CORS_HEADERS,
      },
    });
  } catch (err) {
    return badGateway(err as Error);
  }
}

export function isConnectionRefusedError(err: Error): boolean {
  return err instanceof TypeError && /connection refused/i.test(err.message);
}

function badGateway(err: Error): Response {
  return new Response(
    JSON.stringify({ error: err.message, connectionRefused: isConnectionRefusedError(err) }),
    {
      status: 502,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    }
  );
}
