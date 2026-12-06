import type { Household } from "../api/types";

/**
 * Where a recipe lives (a household, or personal) and whether other households can find it in
 * Discover. Without households there is nothing to choose: recipes are personal.
 */
export default function RecipeSharingFields({
  households,
  householdId,
  isPublic,
  onHouseholdChange,
  onPublicChange,
  disabled = false,
  canMove = true,
}: {
  households: Household[];
  householdId: string | null;
  isPublic?: boolean;
  onHouseholdChange: (householdId: string | null) => void;
  // Omit to leave the checkbox out (import)
  onPublicChange?: (isPublic: boolean) => void;
  disabled?: boolean;
  // Only a recipe's owner can move it to another household
  canMove?: boolean;
}) {
  const householdName = households.find((h) => h.id === householdId)?.name;
  return (
    <div className="recipe-sharing">
      {households.length > 0 &&
        (canMove ? (
          <div className="form-group">
            <select
              className="form-input"
              value={householdId ?? ""}
              onChange={(e) => onHouseholdChange(e.target.value || null)}
              disabled={disabled}
              aria-label="Recipe belongs to"
            >
              {households.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}'s recipes
                </option>
              ))}
              <option value="">My recipes (only me)</option>
            </select>
          </div>
        ) : (
          <p className="muted">{householdName ? `${householdName}'s recipe` : "Personal recipe"}</p>
        ))}
      {onPublicChange && (
        <label className="checkbox-row">
          <input type="checkbox" checked={!!isPublic} onChange={(e) => onPublicChange(e.target.checked)} disabled={disabled} />
          <span>
            Public
            <span className="form-hint checkbox-hint">Other households can find it in Discover and save it.</span>
          </span>
        </label>
      )}
    </div>
  );
}
