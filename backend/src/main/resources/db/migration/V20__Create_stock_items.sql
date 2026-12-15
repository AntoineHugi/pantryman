-- What a household (or one user) has at home: the Pantry, in three storage spaces.
-- Not to be confused with pantry_items, the "usual items" of lists.
CREATE TABLE stock_items
(
    id           UUID PRIMARY KEY,
    -- Exactly one of these: a personal pantry, or a household's
    user_id      UUID REFERENCES users (id) ON DELETE CASCADE,
    household_id UUID REFERENCES households (id) ON DELETE CASCADE,
    -- 'fridge', 'freezer' or 'dry'
    storage      VARCHAR(10)    NOT NULL,
    name         VARCHAR(255)   NOT NULL,
    quantity     NUMERIC(12, 3) NOT NULL DEFAULT 1,
    unit         VARCHAR(16),
    -- Best before, optional
    expires_on   DATE,
    created_at   TIMESTAMP      NOT NULL DEFAULT now(),
    CHECK ((user_id IS NULL) <> (household_id IS NULL))
);

CREATE INDEX idx_stock_items_user ON stock_items (user_id);
CREATE INDEX idx_stock_items_household ON stock_items (household_id);
