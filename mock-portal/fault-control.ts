import { DEFAULT_FAULTS, normalizeFaults } from '../src/core/faults';
import type { PortalFaults } from '../src/core/types';

/**
 * In-memory fault injection controller for the mock portal. Configuration
 * persists across requests until explicitly reset, so the chaos test can
 * inject a fault, observe UNKNOWN, then clear faults before recovery.
 */
export class FaultController {
  private faults: PortalFaults = { ...DEFAULT_FAULTS };

  get(): PortalFaults {
    return { ...this.faults };
  }

  set(input: unknown): PortalFaults {
    const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
    const merged = { ...this.faults, ...raw };
    this.faults = normalizeFaults(merged);
    return this.get();
  }

  reset(): PortalFaults {
    this.faults = { ...DEFAULT_FAULTS };
    return this.get();
  }
}
