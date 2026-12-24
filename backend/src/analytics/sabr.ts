/**
 * SABR (Hagan et al. 2002) lognormal volatility approximation, with alpha solved so the
 * at-the-money vol matches a given ATM vol. Forward and strike must be positive.
 */

export interface SabrParams {
  beta: number; // CEV exponent, 0 (normal-like) to 1 (lognormal)
  rho: number; // correlation of forward and vol, -1 < rho < 1
  nu: number; // vol of vol, 0 or more
}

/** The [1 + (...)T] time correction shared by the ATM and general formulas. */
function timeTerm(fk: number, alpha: number, { beta, rho, nu }: SabrParams, t: number): number {
  const b = 1 - beta;
  const scale = fk ** (b / 2);
  return (
    1 +
    ((b * b * alpha * alpha) / (24 * scale * scale) +
      (rho * beta * nu * alpha) / (4 * scale) +
      ((2 - 3 * rho * rho) * nu * nu) / 24) *
      t
  );
}

/** z / x(z), which tends to 1 as z tends to 0. */
function zOverX(z: number, rho: number): number {
  if (Math.abs(z) < 1e-7) return 1 - (rho * z) / 2;
  const x = Math.log((Math.sqrt(1 - 2 * rho * z + z * z) + z - rho) / (1 - rho));
  return z / x;
}

/** Black vol at strike K for forward F and expiry t (years). */
export function sabrVol(f: number, k: number, t: number, alpha: number, p: SabrParams): number {
  const b = 1 - p.beta;
  const fk = f * k;
  const logFk = Math.log(f / k);
  const scale = fk ** (b / 2);
  const denominator = scale * (1 + (b * b * logFk * logFk) / 24 + (b ** 4 * logFk ** 4) / 1920);
  const z = (p.nu / alpha) * scale * logFk;
  return (alpha / denominator) * zOverX(z, p.rho) * timeTerm(fk, alpha, p, t);
}

/** Alpha such that sabrVol(F, F) equals atmVol, by Newton's method from the beta-only guess. */
export function calibrateAlpha(f: number, t: number, atmVol: number, p: SabrParams): number {
  const base = f ** (1 - p.beta);
  const atm = (alpha: number) => (alpha / base) * timeTerm(f * f, alpha, p, t) - atmVol;
  let alpha = atmVol * base;
  for (let i = 0; i < 20; i++) {
    const h = alpha * 1e-6;
    const step = atm(alpha) / ((atm(alpha + h) - atm(alpha - h)) / (2 * h));
    alpha = Math.max(alpha - step, alpha / 10);
    if (Math.abs(step) < 1e-14) break;
  }
  return alpha;
}

/** Vol at K from the ATM vol: alpha is fitted to this forward and expiry first. */
export function smileVol(f: number, k: number, t: number, atmVol: number, p: SabrParams): number {
  return sabrVol(f, k, t, calibrateAlpha(f, t, atmVol, p), p);
}
