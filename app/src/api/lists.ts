import apiClient, { type RequestOptions } from './client';
import type { AddRecipeToListRequest, AddRecipeToListResponse, CreateListRequest, GroceryList } from './types';

export const listsApi = {
  getAll: async (): Promise<GroceryList[]> => {
    const response = await apiClient.get<GroceryList[]>('/lists');
    return response.data;
  },

  getById: async (id: string): Promise<GroceryList> => {
    const response = await apiClient.get<GroceryList>(`/lists/${id}`);
    return response.data;
  },

  // With an ID made on the device, sending it again returns the same list
  create: async (data: CreateListRequest, options?: RequestOptions): Promise<GroceryList> => {
    const response = await apiClient.post<GroceryList>('/lists', data, options);
    return response.data;
  },

  update: async (id: string, name: string, options?: RequestOptions): Promise<void> => {
    await apiClient.patch(`/lists/${id}`, { name }, options);
  },

  // householdId null makes the list personal again
  setHousehold: async (id: string, householdId: string | null, options?: RequestOptions): Promise<GroceryList> => {
    const response = await apiClient.put<GroceryList>(`/lists/${id}/household`, { householdId }, options);
    return response.data;
  },

  // Scaled and merged into the items already on the list
  addRecipe: async (id: string, data: AddRecipeToListRequest): Promise<AddRecipeToListResponse> => {
    const response = await apiClient.post<AddRecipeToListResponse>(`/lists/${id}/recipes`, data);
    return response.data;
  },

  delete: async (id: string, options?: RequestOptions): Promise<void> => {
    await apiClient.delete(`/lists/${id}`, options);
  },
};