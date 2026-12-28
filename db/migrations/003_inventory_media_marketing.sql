-- Inventory intelligence: richer product facts, AI-written copy, product videos,
-- saved marketing content and remembered customer preferences.

-- Joins a text[] for the generated search column (array_to_string itself is only STABLE).
create or replace function revive_join_text(text[]) returns text
  language sql immutable parallel safe as $$ select coalesce(array_to_string($1, ' '), '') $$;

alter table products
  add column model           text,
  add column shoe_type       text,
  add column color           text,
  add column material        text,
  add column origin          text,
  add column condition_notes text,
  -- Cost price: internal only, never shown to the AI or customers.
  add column purchase_price  numeric(12, 2) check (purchase_price is null or purchase_price >= 0),
  add column selling_points  text[] not null default '{}',
  add column tags            text[] not null default '{}',
  -- Owner-approved AI copy: short_description, marketing_description, retail_copy, wholesale_copy, audience, keywords.
  add column content         jsonb not null default '{}',
  -- The last AI image analysis the owner reviewed and saved (with confidence levels).
  add column ai_analysis     jsonb,
  add column ai_reviewed_at  timestamptz;

drop index products_search_trgm;
alter table products drop column search_text;
alter table products add column search_text text generated always as (
  lower(coalesce(name, '') || ' ' || coalesce(brand, '') || ' ' || coalesce(model, '') || ' ' || coalesce(category, '') || ' ' ||
        coalesce(shoe_type, '') || ' ' || coalesce(color, '') || ' ' || coalesce(material, '') || ' ' || coalesce(sku, '') || ' ' ||
        revive_join_text(tags) || ' ' || coalesce(description, ''))) stored;
create index products_search_trgm on products using gin (search_text gin_trgm_ops);
create index products_color_idx on products (lower(color));
create index products_channel_idx on products (is_retail, is_wholesale, active);

-- Automatic product IDs (RV-1001, RV-1002, ...) for rows imported without a SKU.
create sequence product_sku_seq start 1001;
select setval('product_sku_seq', greatest(1001, coalesce(
  (select max(substring(sku from '^RV-([0-9]{1,9})$')::bigint) + 1 from products where sku ~ '^RV-[0-9]{1,9}$'), 1001)), false);

create table product_videos (
  id            bigserial primary key,
  product_id    bigint not null references products (id) on delete cascade,
  -- WhatsApp-ready MP4 (H.264/AAC, size-capped) used for previews and sending.
  url           text not null check (url ~ '^https://'),
  original_url  text check (original_url is null or original_url ~ '^https://'),
  thumbnail_url text check (thumbnail_url is null or thumbnail_url ~ '^https://'),
  public_id     text,
  duration_sec  numeric(8, 2),
  bytes         bigint,
  position      integer not null default 0,
  created_at    timestamptz not null default now()
);
create index product_videos_product_idx on product_videos (product_id, position);
alter table product_videos enable row level security;

create table marketing_contents (
  id             bigserial primary key,
  title          text not null check (length(title) between 1 and 200),
  platform       text not null check (platform in ('facebook', 'instagram', 'whatsapp')),
  content_type   text not null,
  language       text not null,
  style          text not null,
  audience       text not null default 'retail' check (audience in ('retail', 'wholesale', 'general')),
  product_ids    bigint[] not null default '{}',
  body           text not null check (length(body) between 1 and 8000),
  hashtags       text[] not null default '{}',
  call_to_action text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger marketing_contents_updated before update on marketing_contents for each row execute function set_updated_at();
create index marketing_contents_created_idx on marketing_contents (created_at desc);
alter table marketing_contents enable row level security;

-- What the AI learned the customer likes: sizes, brands, colours, categories, budget.
alter table customers add column preferences jsonb not null default '{}';
