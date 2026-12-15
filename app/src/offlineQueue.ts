import type { MutationOptions, QueryClient } from '@tanstack/react-query';
import { isNetworkError, markOffline } from './network';

/**
 * Changes made on the device to list items, lists, meal plans and the Pantry go through one queue. Each change
 * is a plain object: it is applied to the cached data at once (onMutate), then sent to the server,
 * one change at a time, in the order they were made (one `scope`). Without an answer the queue
 * pauses until the server can be reached (network.ts) and is saved with the query cache, so it is
 * sent after the next start too (queryClient.ts, main.tsx).
 *
 * The device's changes win: data fetched from the server while changes are still queued gets them
 * applied on top (`pendingChanges`), so a refetch can't undo them on screen, and the server ends
 * up with them once they're sent. What others changed meanwhile is kept, except where the same
 * item or field was changed on the device.
 *
 * Every change must be safe to send twice (a retry after the answer was lost) and serializable.
 */

// The mutation key families of queued changes. 'items' is also the scope's name: changes saved by
// older versions of the app use it.
export const QUEUE_FAMILIES = ['items', 'list-changes', 'plan-changes', 'stock-changes'] as const;
export type QueueFamily = (typeof QUEUE_FAMILIES)[number];
const QUEUE_SCOPE = 'items';

// Mutations that must wait for the queued changes before them (confirming a plan, adding a recipe
// to a list that may have been created offline), but that need the server's answer
export const AFTER_QUEUED_CHANGES = { id: QUEUE_SCOPE };

// A request of the queue that gets no answer within this time counts as "no connection": the queue
// pauses and shows as waiting, rather than hanging while the server wakes up (up to a minute).
// Sending again is harmless.
export const QUEUE_REQUEST_TIMEOUT_MS = 15_000;

export function isQueued(key: readonly unknown[] | undefined): boolean {
  return QUEUE_FAMILIES.includes(key?.[0] as QueueFamily);
}

// Changes of these families not yet confirmed by the server (sending, waiting or paused), oldest first
export function pendingChanges<T>(queryClient: QueryClient, families: QueueFamily[]): T[] {
  return queryClient
    .getMutationCache()
    .getAll()
    .filter((m) => m.state.status === 'pending' && families.includes(m.options.mutationKey?.[0] as QueueFamily))
    .sort((a, b) => a.state.submittedAt - b.state.submittedAt || a.mutationId - b.mutationId)
    .map((m) => m.state.variables as T);
}

// How many changes are still to be sent
export function countPendingChanges(queryClient: QueryClient): number {
  return queryClient
    .getMutationCache()
    .getAll()
    .filter((m) => m.state.status === 'pending' && isQueued(m.options.mutationKey)).length;
}

// The options shared by every queued change; registered per family with setMutationDefaults (main.tsx)
export function queuedMutationDefaults<V>(options: {
  send: (change: V) => Promise<unknown>;
  // Applies the change to the cached data
  apply: (change: V) => Promise<void> | void;
  // After the server answered (or refused): refetch what it changed
  settle: (change: V) => Promise<unknown> | void;
}): MutationOptions<void, Error, V> {
  return {
    mutationFn: async (change) => {
      await options.send(change);
    },
    scope: { id: QUEUE_SCOPE },
    networkMode: 'online',
    // No answer: wait (paused) until the server can be reached. Errors from the server aren't retried.
    retry: (_failures, error) => {
      if (!isNetworkError(error)) return false;
      markOffline();
      return true;
    },
    retryDelay: 1000,
    onMutate: options.apply,
    // No rollback on error: later queued changes are already on screen, and a snapshot would undo
    // them too. The refetch shows what the server has.
    onSettled: (_data, _error, change) => options.settle(change),
  };
}

// Sends a change once more after the app restarts: also those that were being sent when it closed
export function resumeQueuedChanges(queryClient: QueryClient) {
  for (const mutation of queryClient.getMutationCache().getAll()) {
    if (mutation.state.status === 'pending' && isQueued(mutation.options.mutationKey)) {
      mutation.continue().catch(() => {
        // Errors are handled by the mutation's own options
      });
    }
  }
}

// A 404 for deleting something that's already gone: the change is done
export function ignoreNotFound(err: unknown): void {
  if ((err as { response?: { status?: number } })?.response?.status === 404) return;
  throw err;
}
