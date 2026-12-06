import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { recipesApi } from '../api/recipes';
import type { Recipe, RecipeInput, RecipeSharingRequest, RecipeSummary } from '../api/types';

// Invalidating `all` also refreshes every recipe detail and Discover
export const recipeKeys = {
  all: ['recipes'] as const,
  discover: ['recipes', 'discover'] as const,
  detail: (recipeId: string) => ['recipes', recipeId] as const,
};

// The user's own and their households' recipes, plus the ones they saved
export function useRecipes() {
  return useQuery({ queryKey: recipeKeys.all, queryFn: recipesApi.getAll });
}

// Other households' public recipes. Not kept offline.
export function useDiscoverRecipes(enabled = true) {
  return useQuery({ queryKey: recipeKeys.discover, queryFn: recipesApi.discover, enabled, gcTime: 5 * 60_000 });
}

export function useRecipe(recipeId: string) {
  return useQuery({ queryKey: recipeKeys.detail(recipeId), queryFn: () => recipesApi.getById(recipeId) });
}

// After any change to a recipe: the recipes page and Discover, but not the other recipes' details
function refreshLists(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: recipeKeys.all, exact: true }),
    queryClient.invalidateQueries({ queryKey: recipeKeys.discover }),
  ]);
}

export function useCreateRecipe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ data, householdId, isPublic }: { data: RecipeInput; householdId: string | null; isPublic: boolean }) =>
      recipesApi.create(data, householdId, isPublic),
    onSuccess: (recipe) => {
      queryClient.setQueryData(recipeKeys.detail(recipe.id), recipe);
      return refreshLists(queryClient);
    },
  });
}

export function useUpdateRecipe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ recipeId, data }: { recipeId: string; data: RecipeInput }) => recipesApi.update(recipeId, data),
    onSuccess: (recipe) => {
      queryClient.setQueryData<Recipe>(recipeKeys.detail(recipe.id), recipe);
      return refreshLists(queryClient);
    },
  });
}

export function useSetRecipeSharing(recipeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: RecipeSharingRequest) => recipesApi.setSharing(recipeId, data),
    onSuccess: (recipe) => {
      queryClient.setQueryData<Recipe>(recipeKeys.detail(recipe.id), recipe);
      return refreshLists(queryClient);
    },
  });
}

export function useDeleteRecipe() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recipeId: string) => recipesApi.delete(recipeId),
    onSuccess: (_, recipeId) => {
      queryClient.setQueryData<RecipeSummary[]>(recipeKeys.all, (recipes) => recipes?.filter((r) => r.id !== recipeId));
      queryClient.removeQueries({ queryKey: recipeKeys.detail(recipeId) });
    },
  });
}

// Save another household's public recipe to one of the user's households (null: personal)
export function useSaveRecipe(recipeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (householdId: string | null) => recipesApi.save(recipeId, householdId),
    onSuccess: (recipe) => {
      queryClient.setQueryData<Recipe>(recipeKeys.detail(recipe.id), recipe);
      return refreshLists(queryClient);
    },
  });
}

export function useUnsaveRecipe(recipeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (householdId: string | null) => recipesApi.unsave(recipeId, householdId),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: recipeKeys.detail(recipeId) }),
      refreshLists(queryClient),
    ]),
  });
}

// A private copy for a household (null: personal); replaces the saved recipe there
export function useCopyRecipe(recipeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (householdId: string | null) => recipesApi.copy(recipeId, householdId),
    onSuccess: (copy) => {
      queryClient.setQueryData(recipeKeys.detail(copy.id), copy);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: recipeKeys.detail(recipeId) }),
        refreshLists(queryClient),
      ]);
    },
  });
}

export function useImportRecipes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, householdId }: { file: unknown; householdId: string | null }) => recipesApi.import(file, householdId),
    onSuccess: () => refreshLists(queryClient),
  });
}
