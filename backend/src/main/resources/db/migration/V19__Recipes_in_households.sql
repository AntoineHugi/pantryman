-- Recipes belong to a household (or are personal, household_id NULL), like lists: the owner and
-- the household's members can see and edit them. A public recipe also shows in everyone's
-- Discover tab, and other households can save it (a link, not a copy).
-- There were no recipes in production when this ran; any left without a creator are dropped.
ALTER TABLE recipes ADD COLUMN owner_id UUID REFERENCES users (id) ON DELETE CASCADE;
UPDATE recipes SET owner_id = created_by;
DELETE FROM recipes WHERE owner_id IS NULL;
ALTER TABLE recipes ALTER COLUMN owner_id SET NOT NULL;

ALTER TABLE recipes ADD COLUMN household_id UUID REFERENCES households (id) ON DELETE SET NULL;
ALTER TABLE recipes ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT false;
-- Set when the owner deletes a public recipe that others saved: they keep it for 14 days
ALTER TABLE recipes ADD COLUMN deleted_at TIMESTAMP;

CREATE INDEX idx_recipes_owner_id ON recipes (owner_id);
CREATE INDEX idx_recipes_household_id ON recipes (household_id);
CREATE INDEX idx_recipes_public ON recipes (is_public) WHERE is_public;

-- A household (or one user, for their personal recipes) saved another household's public recipe
CREATE TABLE recipe_saves
(
    id           UUID PRIMARY KEY,
    recipe_id    UUID      NOT NULL REFERENCES recipes (id) ON DELETE CASCADE,
    household_id UUID REFERENCES households (id) ON DELETE CASCADE,
    user_id      UUID REFERENCES users (id) ON DELETE CASCADE,
    created_at   TIMESTAMP NOT NULL DEFAULT now(),
    CONSTRAINT recipe_saves_one_scope CHECK ((household_id IS NULL) <> (user_id IS NULL))
);

CREATE UNIQUE INDEX ux_recipe_saves_household ON recipe_saves (recipe_id, household_id) WHERE household_id IS NOT NULL;
CREATE UNIQUE INDEX ux_recipe_saves_user ON recipe_saves (recipe_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_recipe_saves_household_id ON recipe_saves (household_id);
CREATE INDEX idx_recipe_saves_user_id ON recipe_saves (user_id);
