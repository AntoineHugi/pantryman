import { UNITS } from '../utils/recipeText';

type QuantityFieldsProps = {
  // Kept as text so the field can be empty while typing; `quantity` is it parsed (null: not valid)
  quantityText: string;
  quantity: number | null;
  onQuantityText: (text: string) => void;
  unit: string;
  onUnit: (unit: string) => void;
};

// Quantity stepper and unit picker, in the editors of list items and Pantry items
export default function QuantityFields({ quantityText, quantity, onQuantityText, unit, onUnit }: QuantityFieldsProps) {
  // Whole steps; "−" stops at 1 (type 0.5 for less)
  const step = (delta: number) => {
    const next = Math.round(((quantity ?? 1) + delta) * 1000) / 1000;
    if (next >= 1 && next <= 100_000) onQuantityText(String(next));
  };

  return (
    <>
      <div className="item-editor-row">
        <div className="stepper">
          <button type="button" onClick={() => step(-1)} disabled={quantity === null || quantity < 2} aria-label="Less">
            −
          </button>
          <input
            type="text"
            inputMode="decimal"
            className="form-input"
            value={quantityText}
            onChange={(e) => onQuantityText(e.target.value)}
            aria-label="Quantity"
            aria-invalid={quantity === null}
          />
          <button type="button" onClick={() => step(1)} disabled={quantity !== null && quantity >= 100_000} aria-label="More">
            +
          </button>
        </div>
        <select className="form-input unit-select" value={unit} onChange={(e) => onUnit(e.target.value)} aria-label="Unit">
          <option value="">—</option>
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
      {quantity === null && <p className="form-error">Quantity must be a number above 0, like 2 or 0.5.</p>}
    </>
  );
}
