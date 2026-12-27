import { logger } from "#veta/logger";

export interface TokenClientConfig {
  userServiceUrl: string;
  clientId: string;
  username: string;
  password: string;
  refreshIntervalMs?: number;
}

interface AuthorizeResponse {
  code: string;
}

interface TokenResponse {
  access_token: string;
}

const DEFAULT_REFRESH_INTERVAL_MS = 45 * 60_000;

function base64UrlEncode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function generateVerifier(): string {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function deriveChallenge(verifier: string): Promise<string> {
  const bytes = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return base64UrlEncode(new Uint8Array(digest));
}

export class TokenClient {
  #config: Required<TokenClientConfig>;
  #timer: ReturnType<typeof setInterval> | undefined;
  #onToken: ((token: string) => void) | undefined;
  #current: string | undefined;

  constructor(config: TokenClientConfig) {
    this.#config = {
      refreshIntervalMs: DEFAULT_REFRESH_INTERVAL_MS,
      ...config,
    };
  }

  async acquire(): Promise<string> {
    const { userServiceUrl, clientId, username, password } = this.#config;

    const verifier = generateVerifier();
    const challenge = await deriveChallenge(verifier);

    const authorizeRes = await fetch(`${userServiceUrl}/oauth/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        username,
        password,
        redirect_uri: "postmessage",
        response_type: "code",
        scope: "openid profile",
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
    });
    if (!authorizeRes.ok) {
      throw new Error(
        `oauth/authorize failed: ${authorizeRes.status} ${await authorizeRes.text()}`
      );
    }
    const { code } = (await authorizeRes.json()) as AuthorizeResponse;

    const tokenRes = await fetch(`${userServiceUrl}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        code,
        grant_type: "authorization_code",
        redirect_uri: "postmessage",
        code_verifier: verifier,
      }),
    });
    if (!tokenRes.ok) {
      throw new Error(`oauth/token failed: ${tokenRes.status} ${await tokenRes.text()}`);
    }
    const { access_token } = (await tokenRes.json()) as TokenResponse;
    if (!access_token) {
      throw new Error("oauth/token response had no access_token");
    }
    return access_token;
  }

  /**
   * Ends a session on the user service (`DELETE /sessions`). Each refresh creates a session, so
   * the previous one is revoked once the new token is in use; otherwise rows pile up (#1573).
   */
  async revoke(token: string): Promise<void> {
    const res = await fetch(`${this.#config.userServiceUrl}/sessions`, {
      method: "DELETE",
      headers: { Cookie: `veta_user=${token}` },
    });
    if (!res.ok) throw new Error(`session revoke failed: ${res.status}`);
  }

  async #revokeQuietly(token: string | undefined): Promise<void> {
    if (token === undefined) return;
    await this.revoke(token).catch((err) => {
      logger.warn("synthetic-trader: previous session revoke failed", { err });
    });
  }

  async #refresh(onToken: (token: string) => void): Promise<void> {
    try {
      const token = await this.acquire();
      logger.info("synthetic-trader: token acquired");
      const previous = this.#current;
      this.#current = token;
      onToken(token);
      await this.#revokeQuietly(previous);
    } catch (err) {
      logger.error("synthetic-trader: token acquisition failed", { err });
    }
  }

  /**
   * Acquires a token now and then on every refresh interval. Scheduled refreshes are skipped
   * while `shouldRefresh` returns false (each one creates a session on the server).
   */
  start(onToken: (token: string) => void, shouldRefresh: () => boolean = () => true): void {
    this.#onToken = onToken;
    this.#refresh(onToken);
    this.#timer = setInterval(() => {
      if (shouldRefresh()) this.#refresh(onToken);
    }, this.#config.refreshIntervalMs);
  }

  /** Acquires a fresh token straight away, e.g. after a long pause. */
  refreshNow(): void {
    if (this.#onToken) this.#refresh(this.#onToken);
  }

  stop(): void {
    if (this.#timer !== undefined) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }
}
