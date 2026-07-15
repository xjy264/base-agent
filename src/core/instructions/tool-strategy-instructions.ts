export const TOOL_STRATEGY_OPEN_TAG = '<tool_strategy>';
export const TOOL_STRATEGY_CLOSE_TAG = '</tool_strategy>';

export function renderToolStrategyInstructions(): string {
  return [
    TOOL_STRATEGY_OPEN_TAG,
    'Use only tools registered for the active agent.',
    'Choose the smallest tool call that adds evidence or performs a required action.',
    'Observe each tool result before continuing or claiming success.',
    'Do not repeat a tool call when the current session history already contains sufficient output.',
    'When a tool returns approval_required, wait for the scoped approval decision.',
    TOOL_STRATEGY_CLOSE_TAG,
  ].join('\n');
}
