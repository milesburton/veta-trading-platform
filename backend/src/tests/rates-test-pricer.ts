import {
  priceRateOptionStrategy,
  validateRateOptionStrategyRequest,
} from "../analytics/rate-option-strategies.ts";
import { priceRateOption, validateRateOptionRequest } from "../analytics/rate-options.ts";
import { priceSwap, validateSwapRequest } from "../analytics/swaps.ts";
import type { RateOptionRequest, RateOptionStrategyRequest } from "../analytics/types.ts";
import { PricingError } from "../rfq/rates-pricer.ts";
import type { Pricer } from "../rfq/rates-products.ts";

/** The analytics pricers in-process, failing the way the /swap and /rate-option routes do. */
function checked<Req, Res>(validate: (r: Req) => string | null, price: (r: Req) => Res) {
  return async (req: Req): Promise<Res> => {
    const problem = validate(req);
    if (problem) throw new PricingError(problem, 400);
    return price(req);
  };
}

export const inProcessPricer: Pricer = {
  swap: checked(validateSwapRequest, priceSwap),
  option: checked(
    (r) => validateRateOptionRequest(r as RateOptionRequest),
    (r) => priceRateOption(r as RateOptionRequest)
  ),
  strategy: checked(
    (r) => validateRateOptionStrategyRequest(r as unknown as RateOptionStrategyRequest),
    (r) => priceRateOptionStrategy(r as unknown as RateOptionStrategyRequest)
  ),
};
