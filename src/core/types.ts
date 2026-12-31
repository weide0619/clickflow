export const SCENARIO_IDS = ['excel-to-form', 'invoice-collector'] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

export const ITEM_STATUSES = ['PENDING', 'SUBMITTING', 'SUCCESS', 'FAILED', 'UNKNOWN', 'SKIPPED'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const BATCH_STATUSES = ['RUNNING', 'NEEDS_RECOVERY', 'COMPLETED', 'FAILED'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const RUN_MODES = ['INITIAL', 'RECOVERY'] as const;
export type RunMode = (typeof RUN_MODES)[number];

export const RUN_STATUSES = ['RUNNING', 'COMPLETED', 'NEEDS_RECOVERY', 'FAILED'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const ACTION_TAKEN = [
  'SUBMITTED',
  'RECONCILED_EXISTING',
  'FAILED',
  'MARKED_UNKNOWN',
  'SKIPPED_DONE',
  'DOWNLOADED',
] as const;
export type ActionTaken = (typeof ACTION_TAKEN)[number];

export interface PortalFaults {
  dropResponseAfterWriteAtKey: string | null;
  failBeforeWriteAtKey: string | null;
  domVariant: boolean;
  invoiceFailPage: number | null;
}

export interface FormRowInput {
  businessKey: string;
  customerName: string;
  amount: string;
  notes: string;
  sourceRow: number;
}

export interface InvoiceMeta {
  invoiceNo: string;
  vendor: string;
  issueDate: string;
  currency: string;
  amount: string;
  page: number;
}

export interface PortalRecord {
  id: number;
  receiptId: string;
  businessKey: string;
  customerName: string;
  amount: string;
  createdAt: number;
}

export interface ReconciliationReport {
  scenario_id: ScenarioId;
  batch_id: string;
  run_id: string;
  input_count: number;
  remote_written_count: number;
  duplicate_count: number;
  missing_count: number;
  faults_injected: number;
  reconciled_from_unknown: number;
  elapsed_ms: number;
  generated_at: number;
  complete: boolean;
  /** Scenario-specific extras (e.g. skipped_existing for invoices). */
  details?: Record<string, unknown>;
}

export interface InvoiceItemPayload {
  invoiceNo: string;
  vendor: string;
  issueDate: string;
  currency: string;
  amount: string;
  page: number;
  /** Populated on success. */
  filePath?: string;
  sha256?: string;
  bytes?: number;
}

export interface FormItemPayload {
  businessKey: string;
  customerName: string;
  amount: string;
  notes: string;
  sourceRow: number;
  /** Populated on success. */
  receiptId?: string;
  remoteRecordId?: number;
  reconciled?: boolean;
}
