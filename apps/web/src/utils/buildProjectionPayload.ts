/**
 * The household-to-projection builder now lives in @retiree-plan/finance-engine
 * (projection/household-input.ts), where the API's household projection routes use
 * it too. These re-exports keep existing page imports working.
 */
export {
  applyScenarioChanges,
  buildHouseholdProjection,
  buildMemberPayload,
  buildProjectionPayload,
  parseScenarioParameters,
  toLiabilityEntries,
} from '@retiree-plan/finance-engine';
export type { LiabilityPayload, ProjectionExpense } from '@retiree-plan/finance-engine';
