import type { BudgetConfig, BudgetLimitAction } from '@tokengate/core';
import type { TokenGateStore } from '../db/store.js';

export class BudgetExceededError extends Error {
  readonly statusCode = 429;
  readonly code = 'budget_exceeded';
  readonly projectTag: string;

  constructor(projectTag: string, reason: string) {
    super(reason);
    this.name = 'BudgetExceededError';
    this.projectTag = projectTag;
  }
}

export interface BudgetEvaluation {
  exceeded: boolean;
  action?: BudgetLimitAction;
  reason?: string;
  matchedBudgetProject?: string;
}

/**
 * Evaluates project-specific and __global__ budget caps against live SQLite spend.
 */
export function evaluateBudgets(
  projectTag: string,
  budgets: BudgetConfig[],
  store: TokenGateStore,
): BudgetEvaluation {
  const relevant = budgets.filter(
    (b) => b.enabled && (b.projectTag === projectTag || b.projectTag === '__global__'),
  );

  // Check project-specific cap first, then __global__
  relevant.sort((a, b) => (a.projectTag === projectTag ? -1 : b.projectTag === projectTag ? 1 : 0));

  for (const budget of relevant) {
    const spend = store.getProjectSpend(budget.projectTag);

    if (budget.dailyTokenLimit !== null && budget.dailyTokenLimit !== undefined && spend.dailyTokens >= budget.dailyTokenLimit) {
      return {
        exceeded: true,
        action: budget.onLimitAction,
        matchedBudgetProject: budget.projectTag,
        reason: `Daily token limit reached for "${budget.projectTag}" (${spend.dailyTokens}/${budget.dailyTokenLimit}).`,
      };
    }

    if (budget.monthlyTokenLimit !== null && budget.monthlyTokenLimit !== undefined && spend.monthlyTokens >= budget.monthlyTokenLimit) {
      return {
        exceeded: true,
        action: budget.onLimitAction,
        matchedBudgetProject: budget.projectTag,
        reason: `Monthly token limit reached for "${budget.projectTag}" (${spend.monthlyTokens}/${budget.monthlyTokenLimit}).`,
      };
    }

    if (budget.dailyUsdLimit !== null && budget.dailyUsdLimit !== undefined && spend.dailyUsd >= budget.dailyUsdLimit) {
      return {
        exceeded: true,
        action: budget.onLimitAction,
        matchedBudgetProject: budget.projectTag,
        reason: `Daily USD budget reached for "${budget.projectTag}" ($${spend.dailyUsd.toFixed(4)}/$${budget.dailyUsdLimit.toFixed(2)}).`,
      };
    }

    if (budget.monthlyUsdLimit !== null && budget.monthlyUsdLimit !== undefined && spend.monthlyUsd >= budget.monthlyUsdLimit) {
      return {
        exceeded: true,
        action: budget.onLimitAction,
        matchedBudgetProject: budget.projectTag,
        reason: `Monthly USD budget reached for "${budget.projectTag}" ($${spend.monthlyUsd.toFixed(4)}/$${budget.monthlyUsdLimit.toFixed(2)}).`,
      };
    }
  }

  return { exceeded: false };
}
