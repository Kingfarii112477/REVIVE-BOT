-- Order numbers get their own prefix so they can never be mistaken for a product ID.
-- Automatic product IDs are RV-1001, RV-1002 … (also used in ads); orders were RV-1001 … too.
-- New orders are ORD-1001 …; existing orders keep their number (lookups match any format).
alter table orders alter column order_number set default ('ORD-' || nextval('order_number_seq'));
