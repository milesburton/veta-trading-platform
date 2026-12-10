// Screenshot runs freeze this clock so every capture is identical. Other specs use real time.
let now: () => number = () => Date.now();
let random: () => number = () => Math.random();

export const mockNow = (): number => now();
export const mockRandom = (): number => random();

export function freezeMockClock(nowMs: number, seed = 1): void {
  let state = seed;
  now = () => nowMs;
  random = () => {
    state = (state * 16_807) % 2_147_483_647;
    return (state - 1) / 2_147_483_646;
  };
}

export function unfreezeMockClock(): void {
  now = () => Date.now();
  random = () => Math.random();
}
