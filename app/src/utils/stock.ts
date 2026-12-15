import type { StockItem, Storage } from '../api/types';
import { formatShortDate, parseDate, today } from './dates';
import { normalizeItemName } from './itemInput';

export const STORAGES: { id: Storage; label: string }[] = [
  { id: 'fridge', label: 'Fridge' },
  { id: 'freezer', label: 'Freezer' },
  { id: 'dry', label: 'Dry storage' },
];

export function storageLabel(storage: Storage): string {
  return STORAGES.find((s) => s.id === storage)?.label ?? storage;
}

export function isStorage(value: string | null): value is Storage {
  return STORAGES.some((s) => s.id === value);
}

// Highlighted from this many days before the date
const SOON_DAYS = 3;

export type ExpiryStatus = 'expired' | 'soon' | 'later';

function daysUntil(date: string): number {
  return Math.round((parseDate(date).getTime() - parseDate(today()).getTime()) / 86_400_000);
}

// What the row shows next to the name, or null without a date
export function describeExpiry(expiresOn: string | null): { text: string; status: ExpiryStatus } | null {
  if (!expiresOn) return null;
  const days = daysUntil(expiresOn);
  if (days < 0) return { text: days === -1 ? 'Expired yesterday' : `Expired ${formatShortDate(expiresOn)}`, status: 'expired' };
  if (days === 0) return { text: 'Expires today', status: 'soon' };
  if (days === 1) return { text: 'Expires tomorrow', status: 'soon' };
  if (days <= SOON_DAYS) return { text: `Expires in ${days} days`, status: 'soon' };
  return { text: `Until ${formatShortDate(expiresOn)}`, status: 'later' };
}

// Soonest best-before first (what to use up), then the items without a date by name
export function sortStock(items: StockItem[]): StockItem[] {
  return [...items].sort((a, b) => {
    if (a.expiresOn && b.expiresOn) return a.expiresOn.localeCompare(b.expiresOn) || a.name.localeCompare(b.name);
    if (a.expiresOn) return -1;
    if (b.expiresOn) return 1;
    return a.name.localeCompare(b.name);
  });
}

// "2 eggs" when 6 eggs are in the fridge: the same name and unit in the same storage space
export function findSameStock(items: StockItem[], storage: Storage, name: string, unit: string | null): StockItem | undefined {
  const key = normalizeItemName(name);
  return items.find((i) => i.storage === storage && (i.unit ?? null) === unit && normalizeItemName(i.name) === key);
}

export type StockAddition = { storage: Storage; name: string; quantity: number; unit: string | null };

export type StockStep = { type: 'add'; item: StockItem } | { type: 'update'; itemId: string; quantity: number };

/**
 * What adding these to a pantry does: the same name and unit in the same storage space gets the
 * amount added (also when two of the additions match each other), anything else is a new item,
 * with its ID made here. One step per item, holding its final quantity, so each is safe to send twice.
 */
export function planStockAdditions(
  items: StockItem[],
  additions: StockAddition[],
  householdId: string | null,
  makeId: () => string
): StockStep[] {
  const working = [...items];
  const steps = new Map<string, StockStep>();
  for (const addition of additions) {
    const existing = findSameStock(working, addition.storage, addition.name, addition.unit);
    if (existing) {
      const quantity = Math.min(Math.round((existing.quantity + addition.quantity) * 1000) / 1000, 100_000);
      const updated = { ...existing, quantity };
      working[working.indexOf(existing)] = updated;
      const step = steps.get(existing.id);
      steps.set(existing.id, step?.type === 'add' ? { type: 'add', item: updated } : { type: 'update', itemId: existing.id, quantity });
    } else {
      const item: StockItem = { ...addition, id: makeId(), householdId, expiresOn: null };
      working.push(item);
      steps.set(item.id, { type: 'add', item });
    }
  }
  return [...steps.values()];
}
