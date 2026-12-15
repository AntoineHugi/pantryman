import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { getErrorMessage } from "../api/client";
import type { Item, StockItem, Storage } from "../api/types";
import BackLink from "../components/BackLink";
import SlowServerNotice from "../components/SlowServerNotice";
import { useFeedback } from "../hooks/useFeedback";
import { useDeleteItems, useList, useRestoreItems } from "../hooks/useGroceryLists";
import { useHouseholds } from "../hooks/useHouseholds";
import { useStock, useStockChanges } from "../hooks/useStock";
import { newId } from "../utils/ids";
import { formatItemQuantity, normalizeItemName } from "../utils/itemInput";
import { planStockAdditions, storageLabel, STORAGES } from "../utils/stock";

type Choice = Storage | "none";

type AddedItem = { id: string; name: string; quantity: string | null; storage: Storage };

const CHOICES: { id: Choice; label: string }[] = [
  { id: "fridge", label: "Fridge" },
  { id: "freezer", label: "Freezer" },
  { id: "dry", label: "Dry" },
  { id: "none", label: "None" },
];

// Where an item went last time: the storage space of something with that name in the pantry
function lastPlace(stock: StockItem[], item: Item): Choice {
  const key = normalizeItemName(item.name);
  return stock.find((s) => normalizeItemName(s.name) === key)?.storage ?? "none";
}

// After shopping: the ticked items go into the pantry, each where the user says (or nowhere).
// A shared list fills its household's pantry, a personal list the user's own.
function ListToPantryPage() {
  const { id = "" } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: list, error, isPending } = useList(id);
  const householdId = list?.householdId ?? null;
  const { data: stock, fetchStatus } = useStock(householdId);
  const stockChanges = useStockChanges(householdId);
  const { data: households = [] } = useHouseholds();
  const deleteItems = useDeleteItems(id);
  const restoreItems = useRestoreItems(id);
  const { toast, confirm } = useFeedback();
  // Only the choices the user changed; the rest start where the item went last time
  const [picked, setPicked] = useState<Record<string, Choice>>({});
  // Set once the items are added: the page then shows what went where
  const [added, setAdded] = useState<AddedItem[] | null>(null);

  const backToList = <BackLink to={`/lists/${id}/items`} label={list?.name ?? "List"} />;

  if (!list) {
    return (
      <div>
        {backToList}
        {error ? (
          <p className="form-error">{getErrorMessage(error, "Could not load grocery list")}</p>
        ) : (
          <>
            <div className="loading">Loading…</div>
            <SlowServerNotice active={isPending} />
          </>
        )}
      </div>
    );
  }

  const ticked = list.items.filter((item) => item.isChecked);
  // Offline without a saved copy of the pantry, items are added without merging
  const stockItems = stock ?? [];
  const isLoadingStock = !stock && fetchStatus === "fetching";
  const choiceOf = (item: Item): Choice => picked[item.id] ?? lastPlace(stockItems, item);
  const chosen = ticked.filter((item) => choiceOf(item) !== "none");
  const pantryName = householdId
    ? `${households.find((h) => h.id === householdId)?.name ?? "your household"}'s pantry`
    : "your personal pantry";

  const handleAdd = () => {
    const steps = planStockAdditions(
      stockItems,
      chosen.map((item) => ({ storage: choiceOf(item) as Storage, name: item.name, quantity: item.quantity, unit: item.unit ?? null })),
      householdId,
      newId
    );
    const onError = (err: unknown) => toast({ message: getErrorMessage(err, "Could not add to the pantry"), isError: true });
    for (const step of steps) {
      if (step.type === "add") stockChanges.put(step.item, { onError });
      else stockChanges.update(step.itemId, { quantity: step.quantity }, { onError });
    }
    setAdded(
      chosen.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: formatItemQuantity(item),
        storage: choiceOf(item) as Storage,
      }))
    );
    window.scrollTo(0, 0);
  };

  const handleClearTicked = async () => {
    const confirmed = await confirm({
      title: "Clear ticked items?",
      message: "Are you sure you want to delete the ticked items?",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    const showError = (fallback: string) => (err: unknown) =>
      toast({ message: getErrorMessage(err, fallback), isError: true });
    deleteItems.mutate(
      ticked.map((item) => item.id),
      { onError: showError("Could not clear the ticked items") }
    );
    navigate(`/lists/${id}/items`, { replace: true });
    toast({
      message: `Cleared ${ticked.length} ticked ${ticked.length === 1 ? "item" : "items"}`,
      actionLabel: "Undo",
      onAction: () => restoreItems.mutate(ticked, { onError: showError("Could not put the items back") }),
    });
  };

  if (added) {
    return (
      <div>
        {backToList}
        <div className="list-header">
          <h1>Added to the pantry</h1>
          <p className="muted">
            {added.length} {added.length === 1 ? "item went" : "items went"} into {pantryName}.
          </p>
        </div>
        {STORAGES.map(({ id: storage }) => {
          const here = added.filter((item) => item.storage === storage);
          if (here.length === 0) return null;
          return (
            <section key={storage} className="pantry-added-group">
              <h2>{storageLabel(storage)}</h2>
              <ul className="items-list">
                {here.map((item) => (
                  <li key={item.id} className="item-row to-pantry-row">
                    <div className="to-pantry-item">
                      <span className="item-name">{item.name}</span>
                      {item.quantity && <span className="item-quantity">{item.quantity}</span>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        <div className="form-actions to-pantry-actions">
          <button className="btn btn-primary" onClick={() => navigate(`/lists/${id}/items`, { replace: true })}>
            Back to list
          </button>
          {ticked.length > 0 && (
            <button className="btn btn-secondary" onClick={handleClearTicked}>
              Clear ticked items
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      {backToList}
      <div className="list-header">
        <h1>Add to Pantry</h1>
        <p className="muted">Where did each ticked item go? They go into {pantryName}.</p>
      </div>

      {ticked.length === 0 ? (
        <div className="empty-state">
          <p>No ticked items. Tick what you bought, then add it here.</p>
        </div>
      ) : (
        <>
          <ul className="items-list">
            {ticked.map((item) => {
              const quantity = formatItemQuantity(item);
              const choice = choiceOf(item);
              return (
                <li key={item.id} className="item-row to-pantry-row">
                  <div className="to-pantry-item">
                    <span className="item-name">{item.name}</span>
                    {quantity && <span className="item-quantity">{quantity}</span>}
                  </div>
                  <div className="segmented to-pantry-choices" role="radiogroup" aria-label={`Where ${item.name} goes`}>
                    {CHOICES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={choice === c.id}
                        className={`segmented-option${choice === c.id ? " active" : ""}`}
                        onClick={() => setPicked({ ...picked, [item.id]: c.id })}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="form-actions to-pantry-actions">
            <button className="btn btn-primary" onClick={handleAdd} disabled={chosen.length === 0 || isLoadingStock}>
              {chosen.length === 0
                ? "Add to Pantry"
                : `Add ${chosen.length} ${chosen.length === 1 ? "item" : "items"} to Pantry`}
            </button>
            <button className="btn btn-secondary" onClick={() => navigate(`/lists/${id}/items`)}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default ListToPantryPage;
