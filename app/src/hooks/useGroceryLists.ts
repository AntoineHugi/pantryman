import {
  MutationObserver,
  useMutation,
  useQuery,
  useQueryClient,
  type MutateOptions,
  type MutationOptions,
  type QueryClient,
} from '@tanstack/react-query';
import { listsApi } from '../api/lists';
import { itemsApi } from '../api/items';
import type { AddRecipeToListRequest, CreateItemRequest, GroceryList, Item, PantryItem } from '../api/types';
import {
  AFTER_QUEUED_CHANGES,
  ignoreNotFound,
  pendingChanges,
  QUEUE_REQUEST_TIMEOUT_MS,
  queuedMutationDefaults,
} from '../offlineQueue';
import { newId } from '../utils/ids';

// Query keys. Invalidating `all` also refreshes every list detail.
export const listKeys = {
  all: ['lists'] as const,
  detail: (listId: string) => ['lists', listId] as const,
};

// Shared by every mutation that changes a list's items, so polling can pause while they run
// (including changes waiting for a connection)
const itemMutationKey = (listId: string) => ['items', listId] as const;
// Creating, renaming, sharing and deleting lists
const listMutationKey = ['list-changes'] as const;

const queued = { timeout: QUEUE_REQUEST_TIMEOUT_MS };

// How often the open list is refetched, so items ticked by others on a shared list show up
const LIST_POLL_MS = 5000;

// More than `besides` item changes of this list are pending (paused ones count)
function isChangingItems(queryClient: QueryClient, listId: string, besides = 0) {
  return queryClient.isMutating({ mutationKey: itemMutationKey(listId) }) > besides;
}

/**
 * Changes to lists themselves, queued like item changes (offlineQueue.ts), so lists can be created,
 * renamed, shared and deleted offline. A new list gets its ID on the device.
 */
export type ListChange =
  | { type: 'createList'; list: GroceryList }
  | { type: 'renameList'; listId: string; name: string }
  | { type: 'shareList'; listId: string; householdId: string | null }
  | { type: 'deleteList'; listId: string };

type AnyListChange = ListChange | ItemChange;

function applyListChange(lists: GroceryList[], change: AnyListChange): GroceryList[] {
  switch (change.type) {
    case 'createList':
      return [...lists.filter((l) => l.id !== change.list.id), change.list];
    case 'deleteList':
      return lists.filter((l) => l.id !== change.listId);
    default:
      return lists.map((l) => (l.id === change.listId ? applyToList(l, change) : l));
  }
}

function applyToList(list: GroceryList, change: AnyListChange): GroceryList {
  switch (change.type) {
    case 'renameList':
      return { ...list, name: change.name };
    case 'shareList':
      return { ...list, householdId: change.householdId };
    case 'createList':
    case 'deleteList':
      return list;
    default:
      return { ...list, items: applyItemChange(list.items, change) };
  }
}

// The server's lists with the changes still queued on this device applied on top: they win
function withPendingChanges(queryClient: QueryClient, lists: GroceryList[]): GroceryList[] {
  return pendingChanges<AnyListChange>(queryClient, ['list-changes', 'items']).reduce(applyListChange, lists);
}

function withPendingChangesTo(queryClient: QueryClient, list: GroceryList): GroceryList {
  return pendingChanges<AnyListChange>(queryClient, ['list-changes', 'items'])
    .filter((c) => ('listId' in c ? c.listId : c.list.id) === list.id)
    .reduce(applyToList, list);
}

// Created on this device and not on the server yet
function isCreatePending(queryClient: QueryClient, listId: string) {
  return pendingChanges<AnyListChange>(queryClient, ['list-changes']).some(
    (c) => c.type === 'createList' && c.list.id === listId
  );
}

export function useLists() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: listKeys.all,
    queryFn: async () => withPendingChanges(queryClient, await listsApi.getAll()),
  });
}

export function useList(listId: string) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: listKeys.detail(listId),
    queryFn: async () => {
      // Not on the server yet: the device's copy is the list
      if (isCreatePending(queryClient, listId)) {
        const local =
          queryClient.getQueryData<GroceryList>(listKeys.detail(listId)) ??
          queryClient.getQueryData<GroceryList[]>(listKeys.all)?.find((l) => l.id === listId);
        if (local) return local;
      }
      return withPendingChangesTo(queryClient, await listsApi.getById(listId));
    },
    // The lists query already has every list with its items: start from that, so the list opens
    // at once. Initial (not placeholder) data, so ticking items works before the first fetch.
    initialData: () => queryClient.getQueryData<GroceryList[]>(listKeys.all)?.find((l) => l.id === listId),
    initialDataUpdatedAt: () => queryClient.getQueryState(listKeys.all)?.dataUpdatedAt,
    // Only while the page is visible. Paused during item changes: a poll answered before the
    // change reaches the server would briefly undo it on screen.
    refetchInterval: () => (isChangingItems(queryClient, listId) ? false : LIST_POLL_MS),
  });
}

async function sendListChange(change: ListChange): Promise<void> {
  switch (change.type) {
    case 'createList': {
      const { id, name, householdId } = change.list;
      // The usual items are queued as item changes of their own, with IDs from the device
      await listsApi.create({ id, name, householdId, defaultItemIds: [] }, queued);
      return;
    }
    case 'renameList':
      await listsApi.update(change.listId, change.name, queued);
      return;
    case 'shareList':
      await listsApi.setHousehold(change.listId, change.householdId, queued);
      return;
    case 'deleteList':
      await listsApi.delete(change.listId, queued).catch(ignoreNotFound);
  }
}

// Registered for ['list-changes'] in main.tsx, like itemMutationDefaults
export function listMutationDefaults(queryClient: QueryClient) {
  return queuedMutationDefaults<ListChange>({
    send: sendListChange,
    apply: async (change) => {
      await queryClient.cancelQueries({ queryKey: listKeys.all });
      queryClient.setQueryData<GroceryList[]>(listKeys.all, (lists) => (lists ? applyListChange(lists, change) : lists));
      if (change.type === 'createList') {
        queryClient.setQueryData(listKeys.detail(change.list.id), change.list);
      } else if (change.type === 'deleteList') {
        queryClient.removeQueries({ queryKey: listKeys.detail(change.listId) });
      } else {
        queryClient.setQueryData<GroceryList>(listKeys.detail(change.listId), (list) => (list ? applyToList(list, change) : list));
      }
    },
    settle: (change) => {
      if (change.type === 'deleteList') return queryClient.invalidateQueries({ queryKey: listKeys.all, exact: true });
      return queryClient.invalidateQueries({ queryKey: listKeys.all });
    },
  });
}

function useListChange() {
  return useMutation<void, Error, ListChange>({ mutationKey: listMutationKey });
}

/**
 * Works offline: the list exists at once, with the chosen usual items on it (`defaults`, as item
 * changes), and is created on the server when it can be reached. Returns the new list.
 */
export function useCreateList() {
  const { mutate } = useListChange();
  const queryClient = useQueryClient();
  return {
    create: (
      { name, householdId, userId, defaults }: { name: string; householdId: string | null; userId: string; defaults: PantryItem[] },
      options?: MutateOptions<void, Error, ListChange>
    ): GroceryList => {
      const list: GroceryList = { id: newId(), name, householdId, userId, items: [] };
      mutate({ type: 'createList', list }, options);
      // Queued after the list itself, so they're sent once it exists
      for (const item of defaults) {
        new MutationObserver<void, Error, ItemChange>(queryClient, { mutationKey: itemMutationKey(list.id) })
          .mutate({
            type: 'add',
            listId: list.id,
            item: { id: newId(), name: item.name, quantity: item.quantity, unit: item.unit, isChecked: false },
          })
          .catch(() => {
            // A refused change shows in the list's refetch
          });
      }
      return list;
    },
  };
}

export function useDeleteList() {
  const { mutate } = useListChange();
  return {
    mutate: (listId: string, options?: MutateOptions<void, Error, ListChange>) => mutate({ type: 'deleteList', listId }, options),
  };
}

export function useRenameList(listId: string) {
  const { mutate } = useListChange();
  return {
    mutate: (name: string, options?: MutateOptions<void, Error, ListChange>) => mutate({ type: 'renameList', listId, name }, options),
  };
}

export function useSetListHousehold(listId: string) {
  const { mutate } = useListChange();
  return {
    mutate: (householdId: string | null, options?: MutateOptions<void, Error, ListChange>) =>
      mutate({ type: 'shareList', listId, householdId }, options),
  };
}

/**
 * Changes to a list's items work offline. Each change is a plain object, applied to the cached list
 * at once and sent in order (one queue, `scope`). Without a connection the queue pauses, is saved
 * with the query cache (`queryClient.ts`) and is sent once the server answers again, even after the
 * app was closed. New items get their ID here, so later changes to them can be queued too.
 */
export type ItemChange =
  | { type: 'add'; listId: string; item: Item }
  | { type: 'update'; listId: string; itemId: string; data: Partial<Item> }
  | { type: 'delete'; listId: string; itemIds: string[] }
  // Undo for deleting: the same items back, with their IDs (so the order stays and a retry can't add them twice)
  | { type: 'restore'; listId: string; items: Item[] };

// Each request can be sent twice without harm (a retry after the answer was lost)
async function sendItemChange(change: ItemChange): Promise<void> {
  const { listId } = change;
  switch (change.type) {
    case 'add': {
      const { id, name, quantity, unit } = change.item;
      await itemsApi.create(listId, { id, name, quantity, unit }, queued);
      return;
    }
    case 'update':
      await itemsApi.update(listId, change.itemId, change.data, queued);
      return;
    case 'delete':
      // Skips items that are already gone
      await itemsApi.deleteMany(listId, change.itemIds, queued);
      return;
    case 'restore':
      await Promise.all(
        change.items.map(({ id, name, quantity, unit, isChecked }) =>
          itemsApi.create(listId, { id, name, quantity, unit, isChecked }, queued)
        )
      );
  }
}

function applyItemChange(items: Item[], change: ItemChange): Item[] {
  switch (change.type) {
    case 'add':
      return [...items.filter((it) => it.id !== change.item.id), change.item];
    case 'update':
      return items.map((it) => (it.id === change.itemId ? { ...it, ...change.data } : it));
    case 'delete':
      return items.filter((it) => !change.itemIds.includes(it.id));
    case 'restore': {
      const ids = new Set(change.items.map((it) => it.id));
      return [...items.filter((it) => !ids.has(it.id)), ...change.items];
    }
  }
}

// Registered for every item mutation (`setMutationDefaults(['items'], ...)` in main.tsx), so a change
// restored from storage after a restart knows how to send itself.
export function itemMutationDefaults(queryClient: QueryClient): MutationOptions<void, Error, ItemChange> {
  return queuedMutationDefaults<ItemChange>({
    send: sendItemChange,
    apply: async (change) => {
      const key = listKeys.detail(change.listId);
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<GroceryList>(key, (list) =>
        list ? { ...list, items: applyItemChange(list.items, change) } : list
      );
    },
    // The refetch after the last change of the list shows what the server has
    settle: (change) => {
      if (isChangingItems(queryClient, change.listId, 1)) return;
      return queryClient.invalidateQueries({ queryKey: listKeys.detail(change.listId) });
    },
  });
}

function useItemChange(listId: string) {
  return useMutation<void, Error, ItemChange>({ mutationKey: itemMutationKey(listId) });
}

type ItemMutateOptions = MutateOptions<void, Error, ItemChange>;

export function useAddItem(listId: string) {
  const { mutate } = useItemChange(listId);
  return {
    mutate: (data: CreateItemRequest, options?: ItemMutateOptions) =>
      mutate({ type: 'add', listId, item: { ...data, id: newId(), isChecked: false } }, options),
  };
}

export function useUpdateItem(listId: string) {
  const { mutate } = useItemChange(listId);
  return {
    mutate: ({ itemId, data }: { itemId: string; data: Partial<Item> }, options?: ItemMutateOptions) =>
      mutate({ type: 'update', listId, itemId, data }, options),
  };
}

export function useDeleteItem(listId: string) {
  const { mutate } = useItemChange(listId);
  return {
    mutate: (itemId: string, options?: ItemMutateOptions) => mutate({ type: 'delete', listId, itemIds: [itemId] }, options),
  };
}

// "Clear ticked items": the IDs shown as ticked, deleted in one request
export function useDeleteItems(listId: string) {
  const { mutate } = useItemChange(listId);
  return {
    mutate: (itemIds: string[], options?: ItemMutateOptions) => mutate({ type: 'delete', listId, itemIds }, options),
  };
}

// Undo for deleting
export function useRestoreItems(listId: string) {
  const { mutate } = useItemChange(listId);
  return {
    mutate: (items: Item[], options?: ItemMutateOptions) => mutate({ type: 'restore', listId, items }, options),
  };
}

// From a recipe page: the list isn't open, so there is no optimistic update; the answer has the new list.
// Needs a connection, and waits for queued changes first (the list may have been created offline).
export function useAddRecipeToList() {
  const queryClient = useQueryClient();
  return useMutation({
    scope: AFTER_QUEUED_CHANGES,
    mutationFn: ({ listId, data }: { listId: string; data: AddRecipeToListRequest }) => listsApi.addRecipe(listId, data),
    onSuccess: ({ list }) => {
      queryClient.setQueryData(listKeys.detail(list.id), list);
      return queryClient.invalidateQueries({ queryKey: listKeys.all, exact: true });
    },
  });
}
