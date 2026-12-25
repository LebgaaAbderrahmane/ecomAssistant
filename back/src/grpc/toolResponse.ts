import type { ToolResult } from '../modules/ai/tools/registry';
import type { ToolErrorCode } from '../modules/ai/tools/errorCodes';

export interface ExecuteToolResponse {
  success: boolean;
  outcome: 'OUTCOME_SUCCESS' | 'OUTCOME_NOT_FOUND' | 'OUTCOME_AMBIGUOUS' | 'OUTCOME_UNSPECIFIED';
  dataJson: string;
  error: string;
  errorCode: 'ERROR_CODE_UNSPECIFIED' | `ERROR_CODE_${ToolErrorCode}`;
}

const outcomeOf = (result: ToolResult): ExecuteToolResponse['outcome'] => {
  if (result.success) return 'OUTCOME_SUCCESS';
  if (result.outcome === 'NOT_FOUND') return 'OUTCOME_NOT_FOUND';
  if (result.outcome === 'AMBIGUOUS') return 'OUTCOME_AMBIGUOUS';
  return 'OUTCOME_UNSPECIFIED';
};

/** Tool errors put every value in double quotes, and a value can be the customer's own words. */
export const logReason = (error: string | undefined): string | undefined =>
  error ? error.replace(/".*"/s, '"..."').slice(0, 200) : undefined;

// A failed tool is still an OK gRPC status: the failure is described in the body.
export const toToolResponse = (result: ToolResult): ExecuteToolResponse => ({
  success: result.success,
  outcome: outcomeOf(result),
  dataJson: JSON.stringify(result.data ?? {}),
  error: result.error ?? '',
  errorCode: result.success ? 'ERROR_CODE_UNSPECIFIED' : `ERROR_CODE_${result.errorCode}`,
});
