interface Reservation {
  remainingQty: number;
  limitPrice: number;
}

export interface DailyBudgetSnapshot {
  filledNotional: number;
  reservedNotional: number;
}

// Filled value plus the unfilled part of working orders. Expired, cancelled
// and rejected orders give their unfilled value back.
export class DailyBudget {
  #cap: number;
  #dayKey: string;
  #filled = 0;
  #reservations = new Map<string, Reservation>();
  #anonymous = 0;

  constructor(cap: number, dayKey: string) {
    this.#cap = cap;
    this.#dayKey = dayKey;
  }

  #rollTo(dayKey: string): void {
    if (dayKey === this.#dayKey) return;
    this.#dayKey = dayKey;
    this.#filled = 0;
    this.#reservations.clear();
  }

  #reservedNotional(): number {
    let total = 0;
    for (const r of this.#reservations.values()) total += r.remainingQty * r.limitPrice;
    return total;
  }

  used(dayKey: string): number {
    this.#rollTo(dayKey);
    return this.#filled + this.#reservedNotional();
  }

  tryReserve(
    dayKey: string,
    clientOrderId: string | undefined,
    quantity: number,
    limitPrice: number
  ): boolean {
    if (this.used(dayKey) + quantity * limitPrice > this.#cap) return false;
    const key = clientOrderId ?? `anonymous-${++this.#anonymous}`;
    this.#reservations.set(key, { remainingQty: quantity, limitPrice });
    return true;
  }

  recordFill(
    dayKey: string,
    clientOrderId: string | null | undefined,
    filledQty: number,
    fillPrice: number
  ): void {
    this.#rollTo(dayKey);
    this.#filled += filledQty * fillPrice;
    const reservation = clientOrderId ? this.#reservations.get(clientOrderId) : undefined;
    if (reservation) {
      reservation.remainingQty = Math.max(0, reservation.remainingQty - filledQty);
    }
  }

  release(clientOrderId: string | null | undefined): void {
    if (clientOrderId) this.#reservations.delete(clientOrderId);
  }

  snapshot(dayKey: string): DailyBudgetSnapshot {
    this.#rollTo(dayKey);
    return { filledNotional: this.#filled, reservedNotional: this.#reservedNotional() };
  }
}
