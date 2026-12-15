import { useState } from 'react';
import type { StockItem, StockItemUpdate, Storage } from '../api/types';
import { formatItemQuantity, validQuantity } from '../utils/itemInput';
import { describeExpiry, STORAGES } from '../utils/stock';
import QuantityFields from './QuantityFields';

type StockItemRowProps = {
  item: StockItem;
  isEditing: boolean;
  onEdit: () => void;
  // Only the fields that changed
  onSave: (changes: StockItemUpdate) => void;
  onCancel: () => void;
  onDelete: () => void;
};

// Tapping the row opens its editor: name, quantity, best-before date, where it's kept
export default function StockItemRow({ item, isEditing, onEdit, onSave, onCancel, onDelete }: StockItemRowProps) {
  if (isEditing) {
    return <StockItemEditor item={item} onSave={onSave} onCancel={onCancel} onDelete={onDelete} />;
  }

  const quantity = formatItemQuantity(item);
  const expiry = describeExpiry(item.expiresOn);
  return (
    <li className={`item-row stock-row${expiry ? ` expiry-${expiry.status}` : ''}`}>
      <button className="stock-row-button" onClick={onEdit} aria-label={`Edit ${item.name}`}>
        <span className="item-text">
          <span className="item-name">{item.name}</span>
          {expiry && <span className="stock-expiry">{expiry.text}</span>}
        </span>
        {quantity && <span className="item-quantity">{quantity}</span>}
      </button>
    </li>
  );
}

function StockItemEditor({ item, onSave, onCancel, onDelete }: Pick<StockItemRowProps, 'item' | 'onSave' | 'onCancel' | 'onDelete'>) {
  const [name, setName] = useState(item.name);
  const [quantityText, setQuantityText] = useState(String(item.quantity));
  const [unit, setUnit] = useState(item.unit ?? '');
  const [expiresOn, setExpiresOn] = useState(item.expiresOn ?? '');
  const [storage, setStorage] = useState<Storage>(item.storage);
  const quantity = validQuantity(quantityText);
  const canSave = !!name.trim() && quantity !== null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    const changes: StockItemUpdate = {};
    if (name.trim() !== item.name) changes.name = name.trim();
    if (quantity !== item.quantity) changes.quantity = quantity;
    if ((unit || null) !== item.unit) changes.unit = unit || null;
    if ((expiresOn || null) !== item.expiresOn) changes.expiresOn = expiresOn || null;
    if (storage !== item.storage) changes.storage = storage;
    onSave(changes);
  };

  return (
    <li className="item-row is-editing">
      <form className="item-editor" onSubmit={handleSubmit}>
        <input
          type="text"
          className="form-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Item name"
          maxLength={200}
          autoFocus
        />
        <QuantityFields
          quantityText={quantityText}
          quantity={quantity}
          onQuantityText={setQuantityText}
          unit={unit}
          onUnit={setUnit}
        />
        <div className="stock-expiry-field">
          <label htmlFor={`expires-${item.id}`}>Best before</label>
          <input
            id={`expires-${item.id}`}
            type="date"
            className="form-input"
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
          />
          {expiresOn && (
            <button type="button" className="btn btn-secondary btn-small" onClick={() => setExpiresOn('')}>
              No date
            </button>
          )}
        </div>
        <div className="segmented stock-storage-picker" role="radiogroup" aria-label="Kept in">
          {STORAGES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={storage === s.id}
              className={`segmented-option${storage === s.id ? ' active' : ''}`}
              onClick={() => setStorage(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="form-actions item-editor-actions">
          <button type="submit" className="btn btn-primary btn-small" disabled={!canSave}>
            Save
          </button>
          <button type="button" className="btn btn-secondary btn-small" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger-outline btn-small" onClick={onDelete}>
            Delete
          </button>
        </div>
      </form>
    </li>
  );
}
