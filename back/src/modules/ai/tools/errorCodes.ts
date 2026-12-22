// Why a tool failed. Mirrors ExecuteToolResponse.ErrorCode in tool.proto, without the prefix.
export const TOOL_ERROR_CODES = [
  'INVALID_ARGUMENT',
  'NOT_FOUND',
  'UNKNOWN_COMMUNE',
  'OUT_OF_STOCK',
  'ORDER_ALREADY_CANCELLED',
  'NO_PENDING_ORDER',
  'HUMAN_TAKEOVER',
  'INTERNAL',
  'ORDER_CHANGED',
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];
