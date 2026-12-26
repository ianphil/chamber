import type { SessionEvent } from '@github/copilot-sdk';
import type { PermissionBlock, ToolCallBlock } from '@chamber/shared/types';
import {
  SdkChatEventContractError,
  mapSdkPermissionCompleted,
  mapSdkPermissionRequested,
  mapSdkToolExecutionComplete,
  mapSdkToolExecutionStart,
} from '../sdk/sdkChatEventMapper';

// Index completed work by its start event. Parallel calls can finish out of order,
// and an interrupted transcript must not leave a permanent spinner in history.
export function sessionWorkLog(events: readonly SessionEvent[]): Map<number, ToolCallBlock | PermissionBlock> {
  const work = new Map<number, ToolCallBlock | PermissionBlock>();
  const tools = new Map<string, { index: number; start: ReturnType<typeof mapSdkToolExecutionStart> }>();
  const permissions = new Map<string, { index: number; request: ReturnType<typeof mapSdkPermissionRequested> }>();

  for (const [index, event] of events.entries()) {
    try {
      switch (event?.type) {
        case 'user.message':
          tools.clear();
          permissions.clear();
          break;
        case 'tool.execution_start': {
          const start = mapSdkToolExecutionStart(event);
          tools.set(start.toolCallId, { index, start });
          break;
        }
        case 'tool.execution_complete': {
          const { toolCallId, success, result, error } = mapSdkToolExecutionComplete(event);
          const tool = tools.get(toolCallId);
          if (!tool) break;
          tools.delete(toolCallId);
          work.set(tool.index, {
            type: 'tool_call',
            toolCallId,
            toolName: tool.start.toolName,
            arguments: tool.start.args,
            parentToolCallId: tool.start.parentToolCallId,
            status: success ? 'done' : 'error',
            output: result,
            error,
          });
          break;
        }
        case 'permission.requested': {
          const request = mapSdkPermissionRequested(event);
          permissions.set(request.requestId, { index, request });
          break;
        }
        case 'permission.completed': {
          const { requestId, outcome } = mapSdkPermissionCompleted(event);
          const permission = permissions.get(requestId);
          if (!permission) break;
          permissions.delete(requestId);
          work.set(permission.index, { ...permission.request, type: 'permission', outcome });
          break;
        }
      }
    } catch (error) {
      // A malformed historical event should not prevent the rest of the chat from opening.
      if (!(error instanceof SdkChatEventContractError)) throw error;
    }
  }
  return work;
}
