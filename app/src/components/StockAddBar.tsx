import { useRef, useState } from 'react';
import { getErrorMessage } from '../api/client';
import type { Item, StockItem, Storage } from '../api/types';
import { useFeedback } from '../hooks/useFeedback';
import { useItemSuggestions } from '../hooks/useItemSuggestions';
import { useStockChanges } from '../hooks/useStock';
import { formatItemQuantity, parseItemInput, type ParsedItem } from '../utils/itemInput';
import { newId } from '../utils/ids';
import { planStockAdditions, storageLabel } from '../utils/stock';

// The suggestions don't leave anything out: more eggs can always go in the fridge
const NO_ITEMS: Item[] = [];

// Like the list's add bar: "6 eggs" or "500 g mince". Something already there in the same unit
// gets the amount added ("2 eggs" next to 6 makes 8).
export default function StockAddBar({
  householdId,
  storage,
  items,
}: {
  householdId: string | null;
  storage: Storage;
  items: StockItem[];
}) {
  const [text, setText] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const stock = useStockChanges(householdId);
  const { toast } = useFeedback();
  const parsed = parseItemInput(text);
  const suggestions = useItemSuggestions(NO_ITEMS, parsed.name);
  const showSuggestions = isFocused && suggestions.length > 0;

  const onError = (err: unknown) => toast({ message: getErrorMessage(err, 'Could not add the item'), isError: true });

  const add = ({ name, quantity, unit }: ParsedItem) => {
    if (!name) return;
    const [step] = planStockAdditions(items, [{ storage, name, quantity, unit }], householdId, newId);
    if (step.type === 'update') {
      const existing = items.find((i) => i.id === step.itemId)!;
      stock.update(step.itemId, { quantity: step.quantity }, { onError });
      toast({
        message: `${existing.name} was already in the ${storageLabel(storage).toLowerCase()}. It's now ${formatItemQuantity({ quantity: step.quantity, unit }) || 1}.`,
      });
    } else {
      stock.put(step.item, { onError });
    }
    setText('');
    inputRef.current?.focus();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    add(parsed);
  };

  // Tapping a button would otherwise take focus from the input and close the phone's keyboard
  const keepFocus = (e: React.PointerEvent) => e.preventDefault();

  return (
    <div className="add-item-bar">
      <form className="add-item-form" onSubmit={handleSubmit}>
        <input
          ref={inputRef}
          type="text"
          className="form-input"
          placeholder="Add, e.g. 6 eggs"
          aria-label={`Add to the ${storageLabel(storage).toLowerCase()}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          enterKeyHint="done"
          autoComplete="off"
          maxLength={200}
        />
        <button type="submit" className="btn btn-primary" onPointerDown={keepFocus} disabled={!parsed.name}>
          Add
        </button>
      </form>
      {showSuggestions && (
        <div className="suggestions" aria-label="Suggestions">
          {suggestions.map((name) => (
            <button
              key={name}
              type="button"
              className="suggestion-chip"
              onPointerDown={keepFocus}
              onClick={() => add(parsed.name ? { ...parsed, name } : { name, quantity: 1, unit: null })}
            >
              + {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
