// Logging off must always reach the login page, even if the server call stalls or a local
// clean-up step throws. See "Logging off" in platform/security.
const LOGOUT_TIMEOUT_MS = 4_000;

export interface LogoutSteps {
  readonly request: () => PromiseLike<unknown>;
  readonly cleanups: readonly (() => void)[];
  readonly navigate: () => void;
  readonly timeoutMs?: number;
}

const settleWithin = (work: PromiseLike<unknown>, ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    Promise.resolve(work)
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(timer);
        resolve();
      });
  });

const runQuietly = (step: () => void): void => {
  try {
    step();
  } catch (err) {
    console.error("[logout] clean-up step failed", err);
  }
};

const startRequest = (request: () => PromiseLike<unknown>): PromiseLike<unknown> => {
  try {
    return request();
  } catch (err) {
    return Promise.reject(err);
  }
};

export async function performLogout(steps: LogoutSteps): Promise<void> {
  await settleWithin(startRequest(steps.request), steps.timeoutMs ?? LOGOUT_TIMEOUT_MS);
  for (const step of steps.cleanups) runQuietly(step);
  steps.navigate();
}
