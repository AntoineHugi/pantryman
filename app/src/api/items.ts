import apiClient, { type RequestOptions } from './client';
import type { Item, CreateItemRequest } from './types';

export const itemsApi = {
  getAll: async (listId: string): Promise<Item[]> => {
    const response = await apiClient.get<Item[]>(`/lists/${listId}/items`);
    return response.data;
  },

  create: async (listId: string, data: CreateItemRequest, options?: RequestOptions): Promise<Item> => {
    const response = await apiClient.post<Item>(`/lists/${listId}/items`, data, options);
    return response.data;
  },

  // unit: undefined leaves it as it is, null removes it (sent as "", which the server reads as "no unit")
  update: async (listId: string, itemId: string, data: Partial<Item>, options?: RequestOptions): Promise<void> => {
    const body = data.unit === null ? { ...data, unit: '' } : data;
    await apiClient.patch(`/lists/${listId}/items/${itemId}`, body, options);
  },

  delete: async (listId: string, itemId: string): Promise<void> => {
    await apiClient.delete(`/lists/${listId}/items/${itemId}`);
  },

  // All or nothing. IDs no longer on the list are skipped. Returns how many were deleted.
  deleteMany: async (listId: string, itemIds: string[], options?: RequestOptions): Promise<number> => {
    const response = await apiClient.post<{ deleted: number }>(`/lists/${listId}/items/bulk-delete`, { itemIds }, options);
    return response.data.deleted;
  },
};