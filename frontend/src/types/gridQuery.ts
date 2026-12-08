/**
 * Grid query types, frontend copy of the contract defined in
 * backend/src/types/gridQuery.ts. Deliberately duplicated (not imported
 * cross-boundary) so frontend and backend can evolve independently.
 */

import type { ExprGroup } from "./gridPrefs.ts";

export type GridId = "orderBlotter" | "executions";

export interface GridQueryRequest {
  gridId: GridId;
  filterExpr: ExprGroup;
  sortField: string | null;
  sortDir: "asc" | "desc" | null;
  offset: number;
  limit: number;
  /** Order blotter only: totals for every matching order, not just this page. */
  summary?: boolean;
  /** Order blotter only. */
  pivot?: GridPivotRequest;
}

export type PivotField = "asset" | "side" | "strategy" | "status" | "desk" | "userId";

export interface GridPivotRequest {
  rowField: PivotField;
  columnField: PivotField | null;
}

export interface GridSummary {
  orders: number;
  quantity: number;
  filled: number;
  fillPct: number;
  avgQuantity: number;
  /** Null when the orders are in more than one currency. */
  filledValue: number | null;
  currency: string | null;
  /** Null when the orders cover more than one instrument, or nothing filled. */
  avgFillPrice: number | null;
}

export interface GridPivotResult {
  columns: string[];
  columnTotals: Record<string, GridSummary>;
  rows: { key: string; total: GridSummary; cells: Record<string, GridSummary> }[];
}

export interface GridQueryResponse<T = Record<string, unknown>> {
  rows: T[];
  /** Total matching rows before slicing (for pagination display). */
  total: number;
  /** Server-side eval time in milliseconds (feeds observability). */
  evalMs: number;
  summary?: GridSummary;
  pivot?: GridPivotResult;
}
