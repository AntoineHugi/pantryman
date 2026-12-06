import {
  MutationObserver,
  useMutation,
  useQuery,
  useQueryClient,
  type MutateOptions,
  type QueryClient,
} from '@tanstack/react-query';
import { mealPlansApi } from '../api/mealPlans';
import type { MealChoice, MealPlan, MealPlanEntry, MealSlot } from '../api/types';
import {
  AFTER_QUEUED_CHANGES,
  ignoreNotFound,
  pendingChanges,
  QUEUE_REQUEST_TIMEOUT_MS,
  queuedMutationDefaults,
} from '../offlineQueue';
import { addDays } from '../utils/dates';
import { newId } from '../utils/ids';
import { listKeys } from './useGroceryLists';

// Invalidating `all` also refreshes every plan
export const mealPlanKeys = {
  all: ['meal-plans'] as const,
  detail: (planId: string) => ['meal-plans', planId] as const,
};

const planMutationKey = (planId: string) => ['plan-changes', planId] as const;
const queued = { timeout: QUEUE_REQUEST_TIMEOUT_MS };

const sameSlot = (a: MealSlot, b: MealSlot) => a.date === b.date && a.meal === b.meal;
const MEAL_ORDER = ['lunch', 'dinner'];

/**
 * Changes to meal plans work offline, queued like item changes (offlineQueue.ts). Each is safe to
 * send twice: a slot is set or emptied (a move is two of those), and a day is added by its date.
 * Confirming a plan into a grocery list needs the server.
 */
export type PlanChange =
  | { type: 'createPlan'; plan: MealPlan }
  | { type: 'deletePlan'; planId: string }
  // The meal's onList is sent as it is, so a moved or restored meal keeps it
  | { type: 'setMeal'; planId: string; entry: MealPlanEntry }
  | { type: 'removeMeal'; planId: string; slot: MealSlot }
  | { type: 'addDay'; planId: string; date: string }
  | { type: 'removeDay'; planId: string; date: string };

const planIdOf = (change: PlanChange) => (change.type === 'createPlan' ? change.plan.id : change.planId);

const choiceOf = (entry: MealPlanEntry): MealChoice =>
  entry.recipeId ? { recipeId: entry.recipeId } : { text: entry.recipeName };

function sortEntries(entries: MealPlanEntry[]) {
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || MEAL_ORDER.indexOf(a.meal) - MEAL_ORDER.indexOf(b.meal));
}

function applyToPlan(plan: MealPlan, change: PlanChange): MealPlan {
  switch (change.type) {
    case 'setMeal':
      return { ...plan, entries: sortEntries([...plan.entries.filter((e) => !sameSlot(e, change.entry)), change.entry]) };
    case 'removeMeal':
      return { ...plan, entries: plan.entries.filter((e) => !sameSlot(e, change.slot)) };
    case 'addDay':
      // Already there (sent twice, or refetched after the server added it)
      if (change.date <= plan.endDate) return plan;
      return { ...plan, days: plan.days + 1, endDate: change.date };
    case 'removeDay': {
      const { date } = change;
      if (plan.days <= 1 || (date !== plan.startDate && date !== plan.endDate)) return plan;
      return {
        ...plan,
        days: plan.days - 1,
        startDate: date === plan.startDate ? addDays(date, 1) : plan.startDate,
        endDate: date === plan.endDate ? addDays(date, -1) : plan.endDate,
        entries: plan.entries.filter((e) => e.date !== date),
      };
    }
    default:
      return plan;
  }
}

// Latest first, like the server
function applyPlanChange(plans: MealPlan[], change: PlanChange): MealPlan[] {
  switch (change.type) {
    case 'createPlan':
      return [...plans.filter((p) => p.id !== change.plan.id), change.plan].sort((a, b) => b.startDate.localeCompare(a.startDate));
    case 'deletePlan':
      return plans.filter((p) => p.id !== change.planId);
    default:
      return plans.map((p) => (p.id === change.planId ? applyToPlan(p, change) : p));
  }
}

function pendingPlanChanges(queryClient: QueryClient) {
  return pendingChanges<PlanChange>(queryClient, ['plan-changes']);
}

async function sendPlanChange(change: PlanChange): Promise<void> {
  switch (change.type) {
    case 'createPlan': {
      const { id, startDate, days, householdId } = change.plan;
      await mealPlansApi.create({ id, startDate, days, householdId }, queued);
      return;
    }
    case 'deletePlan':
      await mealPlansApi.delete(change.planId, queued).catch(ignoreNotFound);
      return;
    case 'setMeal': {
      const { entry } = change;
      await mealPlansApi.setMeal(change.planId, entry, choiceOf(entry), entry.servings, entry.onList, queued);
      return;
    }
    case 'removeMeal':
      await mealPlansApi.removeMeal(change.planId, change.slot, queued).catch(ignoreNotFound);
      return;
    case 'addDay':
      await mealPlansApi.addDay(change.planId, change.date, queued);
      return;
    case 'removeDay':
      await mealPlansApi.removeDay(change.planId, change.date, queued);
  }
}

// Registered for ['plan-changes'] in main.tsx, like itemMutationDefaults
export function planMutationDefaults(queryClient: QueryClient) {
  return queuedMutationDefaults<PlanChange>({
    send: sendPlanChange,
    apply: async (change) => {
      const planId = planIdOf(change);
      await queryClient.cancelQueries({ queryKey: mealPlanKeys.all });
      queryClient.setQueryData<MealPlan[]>(mealPlanKeys.all, (plans) => (plans ? applyPlanChange(plans, change) : plans));
      if (change.type === 'createPlan') queryClient.setQueryData(mealPlanKeys.detail(planId), change.plan);
      else if (change.type === 'deletePlan') queryClient.removeQueries({ queryKey: mealPlanKeys.detail(planId) });
      else queryClient.setQueryData<MealPlan>(mealPlanKeys.detail(planId), (plan) => (plan ? applyToPlan(plan, change) : plan));
    },
    // Once the plan's last queued change is through: what the server has
    settle: (change) => {
      const planId = planIdOf(change);
      const more = pendingPlanChanges(queryClient).filter((c) => planIdOf(c) === planId).length > 1;
      if (more) return;
      // A deleted plan's own query is gone; anything else refreshes the plan and the plans page
      return queryClient.invalidateQueries({ queryKey: mealPlanKeys.all, exact: change.type === 'deletePlan' });
    },
  });
}

export function useMealPlans() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: mealPlanKeys.all,
    queryFn: async () => pendingPlanChanges(queryClient).reduce(applyPlanChange, await mealPlansApi.getAll()),
  });
}

export function useMealPlan(planId: string) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: mealPlanKeys.detail(planId),
    queryFn: async () => {
      const pending = pendingPlanChanges(queryClient).filter((c) => planIdOf(c) === planId);
      // Created on this device and not on the server yet: the device's copy is the plan
      const created = pending.find((c) => c.type === 'createPlan');
      if (created) {
        return queryClient.getQueryData<MealPlan>(mealPlanKeys.detail(planId)) ?? pending.reduce(applyToPlan, created.plan);
      }
      return pending.reduce(applyToPlan, await mealPlansApi.getById(planId));
    },
    // Opens at once from the plans page's data
    placeholderData: () => queryClient.getQueryData<MealPlan[]>(mealPlanKeys.all)?.find((p) => p.id === planId),
  });
}

type PlanMutateOptions = MutateOptions<void, Error, PlanChange>;

function usePlanChange(planId: string) {
  return useMutation<void, Error, PlanChange>({ mutationKey: planMutationKey(planId) });
}

// Works offline: returns the new plan at once
export function useCreateMealPlan() {
  const queryClient = useQueryClient();
  return {
    create: (
      { startDate, days, householdId, userId }: { startDate: string; days: number; householdId: string | null; userId: string },
      options?: PlanMutateOptions
    ): MealPlan => {
      const plan: MealPlan = {
        id: newId(),
        userId,
        householdId,
        startDate,
        endDate: addDays(startDate, days - 1),
        days,
        people: 2,
        listId: null,
        entries: [],
      };
      // Not a hook: the plan's mutation key only exists from here
      new MutationObserver<void, Error, PlanChange>(queryClient, { mutationKey: planMutationKey(plan.id) })
        .mutate({ type: 'createPlan', plan }, options)
        .catch(() => {
          // Handled by options.onError
        });
      return plan;
    },
  };
}

export function useDeleteMealPlan(planId: string) {
  const { mutate } = usePlanChange(planId);
  return { mutate: (options?: PlanMutateOptions) => mutate({ type: 'deletePlan', planId }, options) };
}

// Fills (or replaces) a slot. onList: whether the meal is already on the plan's list.
export function useSetMeal(planId: string) {
  const { mutate } = usePlanChange(planId);
  return { mutate: (entry: MealPlanEntry, options?: PlanMutateOptions) => mutate({ type: 'setMeal', planId, entry }, options) };
}

export function useRemoveMeal(planId: string) {
  const { mutate } = usePlanChange(planId);
  return {
    mutate: (slot: MealSlot, options?: PlanMutateOptions) =>
      mutate({ type: 'removeMeal', planId, slot: { date: slot.date, meal: slot.meal } }, options),
  };
}

// Moves a meal; a meal already in `to` swaps places. Two changes, each safe to send twice.
export function useMoveMeal(planId: string) {
  const { mutate } = usePlanChange(planId);
  return {
    mutate: ({ entry, to, other }: { entry: MealPlanEntry; to: MealSlot; other?: MealPlanEntry }, options?: PlanMutateOptions) => {
      mutate({ type: 'setMeal', planId, entry: { ...entry, date: to.date, meal: to.meal } }, options);
      if (other) mutate({ type: 'setMeal', planId, entry: { ...other, date: entry.date, meal: entry.meal } }, options);
      else mutate({ type: 'removeMeal', planId, slot: { date: entry.date, meal: entry.meal } }, options);
    },
  };
}

export function useAddPlanDay(planId: string) {
  const { mutate } = usePlanChange(planId);
  return {
    mutate: (plan: MealPlan, options?: PlanMutateOptions) =>
      mutate({ type: 'addDay', planId, date: addDays(plan.endDate, 1) }, options),
  };
}

export function useRemovePlanDay(planId: string) {
  const { mutate } = usePlanChange(planId);
  return { mutate: (date: string, options?: PlanMutateOptions) => mutate({ type: 'removeDay', planId, date }, options) };
}

// Needs the server (it builds the list), after the plan's queued changes
export function useConfirmMealPlan(planId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: AFTER_QUEUED_CHANGES,
    mutationFn: () => mealPlansApi.confirm(planId),
    onSuccess: ({ plan, list }) => {
      queryClient.setQueryData(mealPlanKeys.detail(planId), plan);
      queryClient.setQueryData(listKeys.detail(list.id), list);
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: mealPlanKeys.all, exact: true }),
        queryClient.invalidateQueries({ queryKey: listKeys.all, exact: true }),
      ]);
    },
  });
}
