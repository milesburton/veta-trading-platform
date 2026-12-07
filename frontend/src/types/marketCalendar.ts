export interface MarketClosure {
  date: string;
  name: string;
  closesAt?: string;
}

export interface VenueCalendar {
  id: string;
  label: string;
  timezone: string;
  today: string;
  coveredThrough: string;
  closures: MarketClosure[];
}

export interface MarketCalendar {
  venues: VenueCalendar[];
}

export interface VenueClosure extends MarketClosure {
  venueId: string;
  venueLabel: string;
  daysAway: number;
}

export interface ClosureDay {
  date: string;
  daysAway: number;
  closures: VenueClosure[];
}
