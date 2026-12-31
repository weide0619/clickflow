import { portalBaseUrl } from '@/db/runtime';
import type { InvoiceMeta, PortalFaults, PortalRecord } from '@/core/types';

export class PortalClient {
  readonly baseUrl: string;

  constructor(baseUrl: string = portalBaseUrl()) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(8000),
    });
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const message =
        payload && typeof payload === 'object' && 'message' in payload
          ? String((payload as { message: unknown }).message)
          : `Portal request failed with HTTP ${response.status}`;
      throw new Error(message);
    }
    return payload as T;
  }

  async health(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(2000) });
      return response.ok;
    } catch {
      return false;
    }
  }

  async resetAll(): Promise<void> {
    await this.request('/api/admin/reset', { method: 'POST' });
  }

  async setFaults(faults: Partial<PortalFaults>): Promise<PortalFaults> {
    return this.request<PortalFaults>('/api/faults', { method: 'POST', body: JSON.stringify(faults) });
  }

  async resetFaults(): Promise<PortalFaults> {
    return this.request<PortalFaults>('/api/faults/reset', { method: 'POST' });
  }

  async getFaults(): Promise<PortalFaults> {
    return this.request<PortalFaults>('/api/faults');
  }

  async findRecord(businessKey: string): Promise<{ businessKey: string; found: boolean; records: PortalRecord[] }> {
    return this.request(`/api/records?businessKey=${encodeURIComponent(businessKey)}`);
  }

  async listRecords(): Promise<PortalRecord[]> {
    const data = await this.request<{ records: PortalRecord[] }>('/api/records');
    return data.records;
  }

  async listInvoices(): Promise<InvoiceMeta[]> {
    const data = await this.request<{ invoices: InvoiceMeta[] }>('/api/invoices');
    return data.invoices;
  }

  async getDownloadCounts(): Promise<Record<string, number>> {
    const data = await this.request<{ counts: Record<string, number> }>('/api/downloads');
    return data.counts;
  }

  async getAttempts(): Promise<Array<{ id: number; businessKey: string; outcome: string; receiptId: string | null }>> {
    const data = await this.request<{ attempts: Array<{ id: number; businessKey: string; outcome: string; receiptId: string | null }> }>(
      '/api/attempts',
    );
    return data.attempts;
  }
}
