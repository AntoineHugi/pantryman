import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { getErrorMessage } from "../api/client";
import BackLink from "../components/BackLink";
import SlowServerNotice from "../components/SlowServerNotice";
import { useAuth } from "../hooks/useAuth";
import { useFeedback } from "../hooks/useFeedback";
import { useHouseholds } from "../hooks/useHouseholds";
import {
  useCopyRecipe,
  useDeleteRecipe,
  useRecipe,
  useSaveRecipe,
  useSetRecipeSharing,
  useUnsaveRecipe,
} from "../hooks/useRecipes";
import AddRecipeToList from "../components/AddRecipeToList";
import RecipeSharingFields from "../components/RecipeSharingFields";
import type { Household, Recipe } from "../api/types";
import { formatMinutes, formatPeople, formatQuantity, groupBySection } from "../utils/recipeText";
import "../App.css";

const MAX_SERVINGS = 100;

// Where the user saved this recipe: households of theirs (by ID), and null for their personal recipes
function savedScopes(recipe: Recipe): (string | null)[] {
  return [...(recipe.savedHouseholdIds ?? []), ...(recipe.savedPersonally ? [null] : [])];
}

const scopeName = (households: Household[], householdId: string | null) =>
  householdId ? households.find((h) => h.id === householdId)?.name ?? "your household" : "your recipes";

/**
 * Another household's recipe: save it to one of the user's households (or their own recipes), or
 * take it off again. Once its owner deleted it, those who saved it can still save a copy.
 */
function OtherHouseholdsRecipe({ recipe }: { recipe: Recipe }) {
  const { toast } = useFeedback();
  const navigate = useNavigate();
  const { data: households = [] } = useHouseholds();
  const saveRecipe = useSaveRecipe(recipe.id);
  const unsaveRecipe = useUnsaveRecipe(recipe.id);
  const copyRecipe = useCopyRecipe(recipe.id);
  const saved = savedScopes(recipe);
  const targets: (string | null)[] = [...households.map((h) => h.id), null].filter((t) => !saved.includes(t));
  const [target, setTarget] = useState<string | null | undefined>(undefined);
  const chosen = target !== undefined && targets.includes(target) ? target : targets[0];
  const showError = (fallback: string) => (err: unknown) => toast({ message: getErrorMessage(err, fallback), isError: true });

  if (recipe.availableUntil) {
    const copyTo = saved[0] ?? null;
    const until = new Date(recipe.availableUntil).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
    return (
      <div className="card recipe-notice" role="status">
        <p>
          Its owner deleted this recipe. You can still use it until {until}. Save a copy to keep it in{" "}
          {scopeName(households, copyTo)}.
        </p>
        <button
          className="btn btn-primary btn-small"
          disabled={copyRecipe.isPending}
          onClick={() =>
            copyRecipe.mutate(copyTo, {
              onSuccess: (copy) => {
                toast({ message: `Saved a copy of "${recipe.name}"` });
                navigate(`/recipes/${copy.id}`, { replace: true });
              },
              onError: showError("Could not save a copy"),
            })
          }
        >
          Save a copy
        </button>
        <SlowServerNotice active={copyRecipe.isPending} />
      </div>
    );
  }

  return (
    <div className="card recipe-notice">
      {saved.map((scope) => (
        <p key={scope ?? "personal"}>
          Saved to {scopeName(households, scope)}.{" "}
          <button
            type="button"
            className="link-button"
            disabled={unsaveRecipe.isPending}
            onClick={() => unsaveRecipe.mutate(scope, { onError: showError("Could not remove the recipe") })}
          >
            Remove
          </button>
        </p>
      ))}
      {saved.length === 0 && <p>A recipe shared by another household.</p>}
      {targets.length > 0 && (
        <div className="form-actions">
          {targets.length > 1 && (
            <select
              className="form-input"
              value={chosen ?? ""}
              onChange={(e) => setTarget(e.target.value || null)}
              aria-label="Save to"
            >
              {targets.map((t) => (
                <option key={t ?? "personal"} value={t ?? ""}>
                  {t ? `${scopeName(households, t)}'s recipes` : "My recipes (only me)"}
                </option>
              ))}
            </select>
          )}
          <button
            className="btn btn-primary btn-small"
            disabled={saveRecipe.isPending || chosen === undefined}
            onClick={() =>
              saveRecipe.mutate(chosen ?? null, {
                onSuccess: () => toast({ message: `Saved to ${scopeName(households, chosen ?? null)}` }),
                onError: showError("Could not save the recipe"),
              })
            }
          >
            {saved.length === 0 ? "Save recipe" : "Save here too"}
          </button>
        </div>
      )}
      <SlowServerNotice active={saveRecipe.isPending || unsaveRecipe.isPending} />
    </div>
  );
}

// For its household's members: which household it belongs to, and whether it's public
function RecipeSharing({ recipe, isOwner }: { recipe: Recipe; isOwner: boolean }) {
  const { toast } = useFeedback();
  const { data: households = [] } = useHouseholds();
  const setSharing = useSetRecipeSharing(recipe.id);
  const householdId = recipe.householdId ?? null;
  const update = (data: { householdId: string | null; isPublic: boolean }) =>
    setSharing.mutate(data, {
      onError: (err) => toast({ message: getErrorMessage(err, "Could not change who sees the recipe"), isError: true }),
    });

  return (
    <section className="card recipe-section">
      <h2>Who sees it</h2>
      <RecipeSharingFields
        households={households}
        householdId={householdId}
        isPublic={recipe.isPublic}
        canMove={isOwner}
        disabled={setSharing.isPending}
        onHouseholdChange={(id) => update({ householdId: id, isPublic: !!recipe.isPublic })}
        onPublicChange={(isPublic) => update({ householdId, isPublic })}
      />
      <SlowServerNotice active={setSharing.isPending} />
    </section>
  );
}

function RecipePage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { userId } = useAuth();
  const { toast, confirm } = useFeedback();
  const { data: recipe, isPending, error } = useRecipe(id);
  const deleteRecipe = useDeleteRecipe();
  // null = the recipe's own servings. A meal plan links here with its meal's ?servings=
  const [servings, setServings] = useState<number | null>(() => {
    const planned = Number(searchParams.get("servings"));
    return Number.isInteger(planned) && planned >= 1 && planned <= MAX_SERVINGS ? planned : null;
  });
  // Choosing which ingredients go on a grocery list
  const [isAdding, setIsAdding] = useState(false);

  if (isPending) {
    return (
      <div>
        <BackLink to="/recipes" label="Recipes" />
        <div className="loading">Loading…</div>
        <SlowServerNotice active />
      </div>
    );
  }
  if (!recipe) {
    return (
      <div>
        <BackLink to="/recipes" label="Recipes" />
        <p className="form-error">{getErrorMessage(error, "Could not load the recipe")}</p>
      </div>
    );
  }

  // canEdit is missing from recipes cached by older versions: then only the creator could edit
  const canEdit = recipe.canEdit ?? recipe.createdBy === userId;
  const isOwner = (recipe.ownerId ?? recipe.createdBy) === userId;
  const shownServings = servings ?? recipe.servings;
  const scale = shownServings / recipe.servings;

  const handleDelete = async () => {
    const confirmed = await confirm({
      title: "Delete recipe?",
      message: recipe.isPublic
        ? `Delete "${recipe.name}"? Households that saved it keep it for 14 days, to save a copy.`
        : `Delete "${recipe.name}"${recipe.householdId ? " for everyone in the household" : ""}? This can't be undone.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    deleteRecipe.mutate(recipe.id, {
      onSuccess: () => {
        toast({ message: `Deleted "${recipe.name}"` });
        navigate("/recipes", { replace: true });
      },
      onError: (err) => toast({ message: getErrorMessage(err, "Could not delete the recipe"), isError: true }),
    });
  };

  const times = [
    recipe.prepMinutes ? `Prep ${formatMinutes(recipe.prepMinutes)}` : null,
    recipe.cookMinutes ? `Cook ${formatMinutes(recipe.cookMinutes)}` : null,
  ].filter(Boolean);

  return (
    <div className="recipe-page">
      <BackLink to="/recipes" label="Recipes" />
      <h1>{recipe.name}</h1>
      {(times.length > 0 || recipe.tags.length > 0) && (
        <p className="recipe-meta">
          {times.join(" · ")}
          {times.length > 0 && recipe.tags.length > 0 && " · "}
          {recipe.tags.join(", ")}
        </p>
      )}
      {recipe.description && <p className="recipe-description">{recipe.description}</p>}

      {!canEdit && <OtherHouseholdsRecipe recipe={recipe} />}

      <section className="card recipe-section">
        <div className="recipe-section-header">
          <h2>Ingredients</h2>
          <div className="stepper" aria-label="People">
            <button
              type="button"
              onClick={() => setServings(shownServings - 1)}
              disabled={shownServings <= 1}
              aria-label="Fewer people"
            >
              −
            </button>
            <span className="servings-count" aria-live="polite">
              {formatPeople(shownServings)}
            </span>
            <button
              type="button"
              onClick={() => setServings(shownServings + 1)}
              disabled={shownServings >= MAX_SERVINGS}
              aria-label="More people"
            >
              +
            </button>
          </div>
        </div>
        {shownServings !== recipe.servings && (
          <p className="form-hint">
            Amounts adjusted. The recipe feeds {formatPeople(recipe.servings)}.{" "}
            <button type="button" className="link-button" onClick={() => setServings(null)}>Reset</button>
          </p>
        )}
        {isAdding ? (
          <AddRecipeToList recipe={recipe} servings={shownServings} onDone={() => setIsAdding(false)} />
        ) : (
          <>
            {groupBySection(recipe.ingredients).map(({ section, ingredients }) => (
              <div key={section ?? ""}>
                {section && <h3 className="recipe-subheading">{section}</h3>}
                <ul className="ingredient-list">
                  {ingredients.map((ingredient, index) => (
                    <li key={index}>
                      <span className="ingredient-quantity">{formatQuantity(ingredient, scale)}</span>
                      <span>
                        {ingredient.name}
                        {ingredient.note && <span className="muted">, {ingredient.note}</span>}
                        {ingredient.optional && <span className="muted"> (optional)</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <button className="btn btn-primary btn-block add-to-list-button" onClick={() => setIsAdding(true)}>
              Add to grocery list
            </button>
          </>
        )}
      </section>

      {recipe.steps.length > 0 && (
        <section className="card recipe-section">
          <h2>Steps</h2>
          <ol className="step-list">
            {recipe.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </section>
      )}

      {recipe.notes && (
        <section className="card recipe-section">
          <h2>Notes</h2>
          <p className="recipe-notes">{recipe.notes}</p>
        </section>
      )}

      {recipe.sourceUrl && (
        <p>
          <a href={recipe.sourceUrl} target="_blank" rel="noopener noreferrer">
            Original recipe
          </a>
        </p>
      )}

      {canEdit && <RecipeSharing recipe={recipe} isOwner={isOwner} />}

      {canEdit && (
        <div className="form-actions recipe-owner-actions">
          <Link className="btn btn-secondary" to={`/recipes/${recipe.id}/edit`}>
            Edit
          </Link>
          <button className="btn btn-danger-outline" onClick={handleDelete} disabled={deleteRecipe.isPending}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

export default RecipePage;
