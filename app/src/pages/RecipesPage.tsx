import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { getErrorMessage } from "../api/client";
import type { RecipeSummary } from "../api/types";
import OfflineBanner from "../components/OfflineBanner";
import SlowServerNotice from "../components/SlowServerNotice";
import { useDiscoverRecipes, useRecipes } from "../hooks/useRecipes";
import { formatMinutes, formatPeople } from "../utils/recipeText";
import "../App.css";

function recipeMeta(recipe: RecipeSummary) {
  const minutes = (recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0);
  return [
    formatPeople(recipe.servings),
    minutes > 0 ? formatMinutes(minutes) : null,
    recipe.tags.length > 0 ? recipe.tags.join(", ") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function matches(recipe: RecipeSummary, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [recipe.name, recipe.description ?? "", ...recipe.tags].some((text) => text.toLowerCase().includes(q));
}

// Under the name: saved from another household, or deleted by its owner
function recipeBadge(recipe: RecipeSummary) {
  if (recipe.availableUntil) return "Deleted by its owner";
  if (recipe.canEdit === false) return "Saved from Discover";
  return null;
}

function RecipesPage() {
  const [query, setQuery] = useState("");
  // In the URL, so Back from a recipe returns to the same tab
  const [searchParams, setSearchParams] = useSearchParams();
  const isDiscover = searchParams.get("tab") === "discover";
  const own = useRecipes();
  const discover = useDiscoverRecipes(isDiscover);
  const { data: recipes = [], isPending, error } = isDiscover ? discover : own;
  const shown = recipes.filter((recipe) => matches(recipe, query));
  const showTab = (discover: boolean) => setSearchParams(discover ? { tab: "discover" } : {}, { replace: true });

  return (
    <div>
      <div className="page-header recipes-header">
        <h1>Recipes</h1>
        <div className="header-actions">
          <Link className="btn btn-secondary btn-small" to="/recipes/import">
            Import
          </Link>
          <Link className="btn btn-primary btn-small" to="/recipes/new">
            + New
          </Link>
        </div>
      </div>

      <div className="segmented" role="tablist">
        <button role="tab" aria-selected={!isDiscover} className={`segmented-option${isDiscover ? "" : " active"}`} onClick={() => showTab(false)}>
          Our recipes
        </button>
        <button role="tab" aria-selected={isDiscover} className={`segmented-option${isDiscover ? " active" : ""}`} onClick={() => showTab(true)}>
          Discover
        </button>
      </div>

      {error && recipes.length === 0 && <p className="form-error">{getErrorMessage(error, "Could not load recipes")}</p>}
      {recipes.length > 0 && <OfflineBanner error={error} />}

      {isPending && (
        <>
          <div className="loading">Loading…</div>
          <SlowServerNotice active />
        </>
      )}

      {!isPending && recipes.length === 0 && !error && (isDiscover ? (
        <div className="empty-state">
          <p>No public recipes from other households yet.</p>
        </div>
      ) : (
        <div className="empty-state">
          <p>No recipes yet. Add your own, or find some in Discover.</p>
          <Link className="btn btn-primary" to="/recipes/new">
            Add the first recipe
          </Link>
        </div>
      ))}

      {recipes.length > 0 && (
        <div className="form-group">
          <input
            type="search"
            className="form-input"
            placeholder="Search by name or tag"
            aria-label="Search recipes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {recipes.length > 0 && shown.length === 0 && <p className="muted">No recipe matches “{query.trim()}”.</p>}

      <ul className="card-list">
        {shown.map((recipe) => (
          <li key={recipe.id}>
            <Link className="list-card recipe-card" to={`/recipes/${recipe.id}`}>
              <span className="list-card-name">{recipe.name}</span>
              <span className="recipe-card-meta">{recipeMeta(recipe)}</span>
              {!isDiscover && recipeBadge(recipe) && <span className="recipe-badge">{recipeBadge(recipe)}</span>}
              {isDiscover && (recipe.savedHouseholdIds?.length || recipe.savedPersonally) && (
                <span className="recipe-badge">Saved</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default RecipesPage;
