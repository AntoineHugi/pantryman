import apiClient from './client';
import type { Recipe, RecipeImportResponse, RecipeInput, RecipeSharingRequest, RecipeSummary } from './types';

// Where a recipe goes: a household's ID, or null for the user's personal recipes
const scopeParams = (householdId: string | null) => ({ householdId: householdId ?? '' });

export const recipesApi = {
  // The user's own and their households' recipes, plus the ones they saved
  getAll: async (): Promise<RecipeSummary[]> => {
    const response = await apiClient.get<RecipeSummary[]>('/recipes');
    return response.data;
  },

  // Other households' public recipes
  discover: async (): Promise<RecipeSummary[]> => {
    const response = await apiClient.get<RecipeSummary[]>('/recipes/discover');
    return response.data;
  },

  getById: async (id: string): Promise<Recipe> => {
    const response = await apiClient.get<Recipe>(`/recipes/${id}`);
    return response.data;
  },

  create: async (data: RecipeInput, householdId: string | null, isPublic: boolean): Promise<Recipe> => {
    const response = await apiClient.post<Recipe>('/recipes', data, {
      params: { ...scopeParams(householdId), public: isPublic },
    });
    return response.data;
  },

  // Members of its household (or its owner, if personal)
  update: async (id: string, data: RecipeInput): Promise<Recipe> => {
    const response = await apiClient.put<Recipe>(`/recipes/${id}`, data);
    return response.data;
  },

  // Any member can make it public or private; only its owner can move it to another household
  setSharing: async (id: string, data: RecipeSharingRequest): Promise<Recipe> => {
    const response = await apiClient.put<Recipe>(`/recipes/${id}/sharing`, data);
    return response.data;
  },

  delete: async (id: string): Promise<void> => {
    await apiClient.delete(`/recipes/${id}`);
  },

  // Another household's public recipe, saved to one of the user's households (a link, not a copy)
  save: async (id: string, householdId: string | null): Promise<Recipe> => {
    const response = await apiClient.put<Recipe>(`/recipes/${id}/save`, null, { params: scopeParams(householdId) });
    return response.data;
  },

  unsave: async (id: string, householdId: string | null): Promise<void> => {
    await apiClient.delete(`/recipes/${id}/save`, { params: scopeParams(householdId) });
  },

  // A private copy, e.g. of a saved recipe its owner deleted. Replaces the saved one there.
  copy: async (id: string, householdId: string | null): Promise<Recipe> => {
    const response = await apiClient.post<Recipe>(`/recipes/${id}/copy`, null, { params: scopeParams(householdId) });
    return response.data;
  },

  // A parsed recipe file (docs/recipe-format.md): one recipe or an array of them
  import: async (file: unknown, householdId: string | null): Promise<RecipeImportResponse> => {
    const response = await apiClient.post<RecipeImportResponse>('/recipes/import', file, {
      params: scopeParams(householdId),
    });
    return response.data;
  },
};
