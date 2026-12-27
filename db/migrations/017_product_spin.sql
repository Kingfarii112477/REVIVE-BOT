-- 360° view of a pair in the shop app: one picture that holds all the steps of a full turn.
-- { url, public_id, frames, cols, width, height }; width and height are those of one step.
-- Additive: an older version of the app ignores the column.
alter table products add column spin jsonb;
