import { useMutation, useQuery, useQueryClient, type MutateOptions, type QueryClient } from '@tanstack/react-query';
import { stockApi } from '../api/stock';
import type { StockItem, StockItemUpdate } from '../api/types';
import { ignoreNotFound, pendingChanges, QUEUE_REQUEST_TIMEOUT_MS, queuedMutationDefaults } from '../offlineQueue';

// householdId null: the user's personal pantry
const scopeOf = (householdId: string | null) => householdId ?? 'personal';

export const stockKeys = {
  scope: (householdId: string | null) => ['stock', scopeOf(householdId)] as const,
};

const stockMutationKey = (householdId: string | null) => ['stock-changes', scopeOf(householdId)] as const;
const queued = { timeout: QUEUE_REQUEST_TIMEOUT_MS };

/**
 * Changes to the Pantry work offline, queued like list items (offlineQueue.ts). Each is safe to
 * send twice: a new item has its ID from the device, an update sets values (adding "2 eggs" to 6
 * sends quantity 8), and deleting what's gone is done.
 */
export type StockChange =
  // Also Undo for a delete: the same item back, with its ID
  | { type: 'add'; item: StockItem }
  | { type: 'update'; householdId: string | null; itemId: string; data: StockItemUpdate }
  | { type: 'delete'; householdId: string | null; itemId: string };

const householdOf = (change: StockChange) => (change.type === 'add' ? change.item.householdId : change.householdId);

function applyStockChange(items: StockItem[], change: StockChange): StockItem[] {
  switch (change.type) {
    case 'add':
      return [...items.filter((i) => i.id !== change.item.id), change.item];
    case 'update':
      return items.map((i) => (i.id === change.itemId ? { ...i, ...change.data } : i));
    case 'delete':
      return items.filter((i) => i.id !== change.itemId);
  }
}

function pendingStockChanges(queryClient: QueryClient, householdId: string | null) {
  return pendingChanges<StockChange>(queryClient, ['stock-changes']).filter(
    (c) => scopeOf(householdOf(c)) === scopeOf(householdId)
  );
}

async function sendStockChange(change: StockChange): Promise<void> {
  switch (change.type) {
    case 'add':
      await stockApi.create(change.item, queued);
      return;
    case 'update':
      await stockApi.update(change.itemId, change.data, queued);
      return;
    case 'delete':
      await stockApi.delete(change.itemId, queued).catch(ignoreNotFound);
  }
}

// Registered for ['stock-changes'] in main.tsx, like itemMutationDefaults
export function stockMutationDefaults(queryClient: QueryClient) {
  return queuedMutationDefaults<StockChange>({
    send: sendStockChange,
    apply: async (change) => {
      const key = stockKeys.scope(householdOf(change));
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<StockItem[]>(key, (items) => applyStockChange(items ?? [], change));
    },
    // Once the pantry's last queued change is through: what the server has
    settle: (change) => {
      const householdId = householdOf(change);
      if (pendingStockChanges(queryClient, householdId).length > 1) return;
      return queryClient.invalidateQueries({ queryKey: stockKeys.scope(householdId) });
    },
  });
}

export function useStock(householdId: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: stockKeys.scope(householdId),
    // The device's queued changes go on top: they win
    queryFn: async () =>
      pendingStockChanges(queryClient, householdId).reduce(applyStockChange, await stockApi.getAll(householdId)),
  });
}

type StockMutateOptions = MutateOptions<void, Error, StockChange>;

// The changes to one pantry (a household's, or the personal one)
export function useStockChanges(householdId: string | null) {
  const { mutate } = useMutation<void, Error, StockChange>({ mutationKey: stockMutationKey(householdId) });
  return {
    update: (itemId: string, data: StockItemUpdate, options?: StockMutateOptions) =>
      mutate({ type: 'update', householdId, itemId, data }, options),
    remove: (itemId: string, options?: StockMutateOptions) => mutate({ type: 'delete', householdId, itemId }, options),
    // A whole item with its ID: a new one made elsewhere (planStockAdditions), or back after a remove (Undo)
    put: (item: StockItem, options?: StockMutateOptions) => mutate({ type: 'add', item }, options),
  };
}
