import type { PolicyRule } from "@mcphub/shared";
import {
  evaluatePolicy,
  type PolicyEvaluationInput,
  type PolicyEvaluationResult,
} from "@mcphub/policy-engine";

export interface PolicyStore {
  listEnabledPolicies(): Promise<PolicyRule[]>;
}

export class PolicyProvider {
  private readonly store: PolicyStore;
  private readonly cacheTtlMs: number;
  private cachedRules: PolicyRule[] | null = null;
  private cacheExpiresAt = 0;

  constructor(store: PolicyStore, cacheTtlMs = 5000) {
    this.store = store;
    this.cacheTtlMs = Math.max(0, cacheTtlMs);
  }

  public invalidate(): void {
    this.cachedRules = null;
    this.cacheExpiresAt = 0;
  }

  /**
   * Loads enabled policies with short TTL caching.
   * Never returns stale cached policies on a refresh error so policy outages fail closed.
   */
  public async getRules(nowMs: number = Date.now()): Promise<PolicyRule[]> {
    if (this.cachedRules && this.cacheTtlMs > 0 && nowMs < this.cacheExpiresAt) {
      return this.cachedRules;
    }

    const rules = await this.store.listEnabledPolicies();
    if (this.cacheTtlMs > 0) {
      this.cachedRules = rules;
      this.cacheExpiresAt = nowMs + this.cacheTtlMs;
    }
    return rules;
  }

  /**
   * Evaluates policies strictly fail-closed: any DB read or evaluation error blocks the call.
   */
  public async evaluate(input: PolicyEvaluationInput): Promise<PolicyEvaluationResult> {
    try {
      const rules = await this.getRules();
      return evaluatePolicy(rules, input);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Policy store unavailable";
      return {
        decision: "block",
        ruleId: "policy-store-error",
        ruleName: "Policy Store Error",
        reason: `Failed to load policies (${msg}); failing closed.`,
        matchedRules: [],
        matchedAt: new Date().toISOString(),
      };
    }
  }
}
