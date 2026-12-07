export type BudgetScope = 'calls' | 'tokens' | 'time' | 'cost';

export class BudgetExceededError extends Error {
  constructor(
    public readonly scope: BudgetScope,
    message: string,
  ) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

export class ProviderUnavailableError extends Error {
  constructor(public readonly provider: string) {
    super(`Provider ${provider} is not configured (missing API key or adapter)`);
    this.name = 'ProviderUnavailableError';
  }
}

export interface ProviderAttemptFailure {
  provider: string;
  model: string;
  error: string;
}

export class AllProvidersFailedError extends Error {
  constructor(public readonly failures: ProviderAttemptFailure[]) {
    super(
      failures.length === 0
        ? 'No LLM provider is configured'
        : `All LLM providers failed: ${failures
            .map((failure) => `${failure.provider}/${failure.model}: ${failure.error}`)
            .join('; ')}`,
    );
    this.name = 'AllProvidersFailedError';
  }
}
