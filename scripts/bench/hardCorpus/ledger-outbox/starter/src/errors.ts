export type LedgerErrorCode =
  | "VALIDATION"
  | "DUPLICATE_ACCOUNT"
  | "UNKNOWN_ACCOUNT"
  | "CURRENCY_MISMATCH"
  | "UNBALANCED"
  | "INSUFFICIENT_FUNDS"
  | "IDEMPOTENCY_CONFLICT"
  | "STALE_LEASE"
  | "UNKNOWN_EVENT";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;

  constructor(code: LedgerErrorCode, message: string) {
    super(message);
    this.name = "LedgerError";
    this.code = code;
  }
}

export const fail = (code: LedgerErrorCode, message: string): never => {
  throw new LedgerError(code, message);
};
