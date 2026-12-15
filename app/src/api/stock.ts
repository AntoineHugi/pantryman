import apiClient, { type RequestOptions } from './client';
import type { StockItem, StockItemUpdate } from './types';

// The Pantry's items (fridge, freezer, dry storage)
export const stockApi = {
  // householdId null: the user's personal pantry
  getAll: async (householdId: string | null): Promise<StockItem[]> => {
    const response = await apiClient.get<StockItem[]>('/stock-items', { params: householdId ? { householdId } : {} });
    return response.data;
  },

  // The ID is made on the device; sending the same item again returns it rather than adding a second one
  create: async (item: StockItem, options?: RequestOptions): Promise<StockItem> => {
    const response = await apiClient.post<StockItem>('/stock-items', item, options);
    return response.data;
  },

  // null (unit, expiresOn) removes it: sent as "", which the server reads as "none"
  update: async (itemId: string, data: StockItemUpdate, options?: RequestOptions): Promise<StockItem> => {
    const body = {
      ...data,
      ...(data.unit === null && { unit: '' }),
      ...(data.expiresOn === null && { expiresOn: '' }),
    };
    const response = await apiClient.patch<StockItem>(`/stock-items/${itemId}`, body, options);
    return response.data;
  },

  delete: async (itemId: string, options?: RequestOptions): Promise<void> => {
    await apiClient.delete(`/stock-items/${itemId}`, options);
  },
};
