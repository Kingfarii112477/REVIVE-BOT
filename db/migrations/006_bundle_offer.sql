-- Bundle offer: 2 or 3+ pairs in one order get a discount the owner sets, capped so the order keeps the owner's
-- minimum profit margin. The discount is taken off the cash-on-delivery amount; the advance delivery charge is unchanged.
alter table orders
  add column if not exists bundle_discount numeric(12, 2) not null default 0 check (bundle_discount >= 0),
  add column if not exists bundle_percent  numeric(5, 2);

alter table orders drop constraint if exists orders_bundle_discount_le_subtotal;
alter table orders add constraint orders_bundle_discount_le_subtotal
  check (bundle_discount = 0 or bundle_discount <= subtotal);
