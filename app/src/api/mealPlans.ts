import apiClient, { type RequestOptions } from './client';
import type { ConfirmMealPlanResponse, CreateMealPlanRequest, MealChoice, MealPlan, MealSlot } from './types';

const slotPath = (planId: string, slot: MealSlot) => `/meal-plans/${planId}/entries/${slot.date}/${slot.meal}`;

export const mealPlansApi = {
  getAll: async (): Promise<MealPlan[]> => {
    const response = await apiClient.get<MealPlan[]>('/meal-plans');
    return response.data;
  },

  getById: async (id: string): Promise<MealPlan> => {
    const response = await apiClient.get<MealPlan>(`/meal-plans/${id}`);
    return response.data;
  },

  // With an ID made on the device, sending it again returns the same plan
  create: async (data: CreateMealPlanRequest, options?: RequestOptions): Promise<MealPlan> => {
    const response = await apiClient.post<MealPlan>('/meal-plans', data, options);
    return response.data;
  },

  delete: async (id: string, options?: RequestOptions): Promise<void> => {
    await apiClient.delete(`/meal-plans/${id}`, options);
  },

  // Replaces whatever is in the slot. Servings default to the plan's people. Pass onList when
  // putting back a removed meal.
  setMeal: async (planId: string, slot: MealSlot, choice: MealChoice, servings?: number, onList?: boolean, options?: RequestOptions): Promise<MealPlan> => {
    const response = await apiClient.put<MealPlan>(slotPath(planId, slot), { ...choice, servings, onList }, options);
    return response.data;
  },

  removeMeal: async (planId: string, slot: MealSlot, options?: RequestOptions): Promise<MealPlan> => {
    const response = await apiClient.delete<MealPlan>(slotPath(planId, slot), options);
    return response.data;
  },

  // A new day after the last one: `date`. Sending it again once the day is there changes nothing.
  addDay: async (planId: string, date: string, options?: RequestOptions): Promise<MealPlan> => {
    const response = await apiClient.post<MealPlan>(`/meal-plans/${planId}/days`, { date }, options);
    return response.data;
  },

  // Only the first or last day; its meals go with it
  // A day no longer in the plan: nothing happens
  removeDay: async (planId: string, date: string, options?: RequestOptions): Promise<MealPlan> => {
    const response = await apiClient.delete<MealPlan>(`/meal-plans/${planId}/days/${date}`, options);
    return response.data;
  },

  // Creates the grocery list "Meal plan - 20.10/26.10", or adds the new meals to the one it has
  confirm: async (planId: string): Promise<ConfirmMealPlanResponse> => {
    const response = await apiClient.post<ConfirmMealPlanResponse>(`/meal-plans/${planId}/confirm`);
    return response.data;
  },
};
