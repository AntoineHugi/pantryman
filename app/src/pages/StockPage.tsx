import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { getErrorMessage } from "../api/client";
import type { StockItem, StockItemUpdate } from "../api/types";
import BackLink from "../components/BackLink";
import OfflineBanner from "../components/OfflineBanner";
import SlowServerNotice from "../components/SlowServerNotice";
import StockAddBar from "../components/StockAddBar";
import StockItemRow from "../components/StockItemRow";
import { useFeedback } from "../hooks/useFeedback";
import { useHouseholds } from "../hooks/useHouseholds";
import { useStock, useStockChanges } from "../hooks/useStock";
import { isStorage, sortStock, storageLabel } from "../utils/stock";

// The Pantry: what's at home, in the fridge, the freezer and dry storage (?storage=, switched in
// the tab bar). A household's pantry is shared by its members; without one, it's personal.
function StockPage() {
  const [searchParams] = useSearchParams();
  const rawStorage = searchParams.get("storage");
  const storage = isStorage(rawStorage) ? rawStorage : "fridge";
  const { data: households = [] } = useHouseholds();
  // "" = personal; undefined = not chosen yet, which defaults to the first household
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const scope = chosen ?? households[0]?.id ?? "";
  const householdId = scope || null;
  const [editingId, setEditingId] = useState<string | null>(null);

  const { data: allItems, isPending, error } = useStock(householdId);
  const stock = useStockChanges(householdId);
  const { toast } = useFeedback();

  const showError = (fallback: string) => (err: unknown) =>
    toast({ message: getErrorMessage(err, fallback), isError: true });

  const items = sortStock((allItems ?? []).filter((i) => i.storage === storage));
  const label = storageLabel(storage);

  const handleSave = (item: StockItem, changes: StockItemUpdate) => {
    setEditingId(null);
    if (Object.keys(changes).length === 0) return;
    stock.update(item.id, changes, { onError: showError("Could not update the item") });
    if (changes.storage) toast({ message: `Moved ${changes.name ?? item.name} to the ${storageLabel(changes.storage).toLowerCase()}` });
  };

  // Immediate, with Undo in the toast
  const handleDelete = (item: StockItem) => {
    setEditingId(null);
    stock.remove(item.id, { onError: showError("Could not delete the item") });
    toast({
      message: `Deleted ${item.name}`,
      actionLabel: "Undo",
      onAction: () => stock.put(item, { onError: showError("Could not put the item back") }),
    });
  };

  return (
    <div>
      <BackLink />
      <div className="list-header">
        <p className="muted stock-kicker">Pantry</p>
        <h1>{label}</h1>
      </div>

      {households.length > 0 && (
        <div className="form-group">
          <select
            className="form-input"
            value={scope}
            onChange={(e) => {
              setEditingId(null);
              setChosen(e.target.value);
            }}
            aria-label="Whose pantry"
          >
            {households.map((h) => (
              <option key={h.id} value={h.id}>{h.name}</option>
            ))}
            <option value="">Personal</option>
          </select>
        </div>
      )}

      <OfflineBanner error={error} />

      {!allItems && isPending ? (
        <>
          <div className="loading">Loading…</div>
          <SlowServerNotice active />
        </>
      ) : !allItems && error ? (
        <p className="form-error">{getErrorMessage(error, "Could not load the pantry")}</p>
      ) : (
        <>
          <StockAddBar householdId={householdId} storage={storage} items={allItems ?? []} />
          {items.length === 0 ? (
            <div className="empty-state">
              <p>Nothing in the {label.toLowerCase()} yet. Add what's in it above.</p>
            </div>
          ) : (
            <ul className="items-list">
              {items.map((item) => (
                <StockItemRow
                  key={item.id}
                  item={item}
                  isEditing={editingId === item.id}
                  onEdit={() => setEditingId(item.id)}
                  onSave={(changes) => handleSave(item, changes)}
                  onCancel={() => setEditingId(null)}
                  onDelete={() => handleDelete(item)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export default StockPage;
