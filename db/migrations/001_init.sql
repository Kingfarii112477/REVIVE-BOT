-- REVIVE PK WhatsApp AI Sales Agent: initial schema
-- Works on Supabase Postgres (free tier) and any PostgreSQL 14+.

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Shared trigger: keep updated_at current
-- ---------------------------------------------------------------------------
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin users
-- ---------------------------------------------------------------------------
create table admin_users (
  id            bigserial primary key,
  email         text not null unique check (email = lower(email) and position('@' in email) > 1),
  password_hash text not null,
  name          text not null default 'Admin',
  role          text not null default 'admin' check (role in ('owner', 'admin', 'agent')),
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger admin_users_updated before update on admin_users for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Products & images
-- ---------------------------------------------------------------------------
create table products (
  id                  bigserial primary key,
  sku                 text not null unique check (sku ~ '^[A-Za-z0-9_-]{2,40}$'),
  name                text not null check (length(name) between 2 and 200),
  brand               text,
  category            text,
  gender              text check (gender in ('men', 'women', 'unisex', 'kids')),
  sizes               text[] not null default '{}',
  condition_grade     text not null default 'A-grade',
  description         text,
  price               numeric(12, 2) check (price is null or price >= 0),
  wholesale_price     numeric(12, 2) check (wholesale_price is null or wholesale_price >= 0),
  wholesale_min_qty   integer check (wholesale_min_qty is null or wholesale_min_qty > 0),
  quantity            integer not null default 0 check (quantity >= 0),
  low_stock_threshold integer not null default 2 check (low_stock_threshold >= 0),
  is_retail           boolean not null default true,
  is_wholesale        boolean not null default false,
  active              boolean not null default true,
  stock_status        text generated always as (
                        case when quantity <= 0 then 'out_of_stock'
                             when quantity <= low_stock_threshold then 'low_stock'
                             else 'in_stock' end) stored,
  search_text         text generated always as (
                        lower(coalesce(name, '') || ' ' || coalesce(brand, '') || ' ' || coalesce(category, '') || ' ' ||
                              coalesce(sku, '') || ' ' || coalesce(description, ''))) stored,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create trigger products_updated before update on products for each row execute function set_updated_at();
create index products_search_trgm on products using gin (search_text gin_trgm_ops);
create index products_sizes_gin on products using gin (sizes);
create index products_category_idx on products (lower(category));
create index products_brand_idx on products (lower(brand));
create index products_active_stock_idx on products (active, quantity);

create table product_images (
  id         bigserial primary key,
  product_id bigint not null references products (id) on delete cascade,
  url        text not null check (url ~ '^https://'),
  public_id  text,
  position   integer not null default 0,
  created_at timestamptz not null default now()
);
create index product_images_product_idx on product_images (product_id, position);

-- ---------------------------------------------------------------------------
-- Customers (CRM)
-- ---------------------------------------------------------------------------
create table customers (
  id              bigserial primary key,
  wa_id           text not null unique check (wa_id ~ '^[0-9]{6,20}$'),
  profile_name    text,
  name            text,
  phone           text,
  city            text,
  address         text,
  customer_type   text not null default 'unknown' check (customer_type in ('unknown', 'retail', 'wholesale', 'general')),
  language        text,
  tags            text[] not null default '{}',
  notes           text,
  opted_out       boolean not null default false,
  opted_out_at    timestamptz,
  last_inbound_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger customers_updated before update on customers for each row execute function set_updated_at();
create index customers_tags_gin on customers using gin (tags);
create index customers_created_idx on customers (created_at desc);
create index customers_name_trgm on customers using gin ((lower(coalesce(name, '') || ' ' || coalesce(profile_name, '') || ' ' || wa_id)) gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- Conversations & messages
-- One conversation thread per WhatsApp customer (history is preserved forever).
-- ---------------------------------------------------------------------------
create table conversations (
  id               bigserial primary key,
  customer_id      bigint not null unique references customers (id) on delete cascade,
  mode             text not null default 'ai' check (mode in ('ai', 'human')),
  status           text not null default 'open' check (status in ('open', 'closed')),
  intent           text check (intent in ('retail', 'wholesale', 'general', 'support')),
  summary          text,
  summary_at       timestamptz,
  needs_attention  boolean not null default false,
  unread_count     integer not null default 0,
  ai_message_count integer not null default 0,
  admin_message_count integer not null default 0,
  followup_count   integer not null default 0,
  last_followup_at timestamptz,
  last_message_at  timestamptz,
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create trigger conversations_updated before update on conversations for each row execute function set_updated_at();
create index conversations_last_msg_idx on conversations (last_message_at desc nulls last);
create index conversations_mode_idx on conversations (mode);

create table messages (
  id              bigserial primary key,
  conversation_id bigint not null references conversations (id) on delete cascade,
  customer_id     bigint not null references customers (id) on delete cascade,
  direction       text not null check (direction in ('inbound', 'outbound')),
  sender          text not null check (sender in ('customer', 'ai', 'admin', 'system')),
  type            text not null default 'text',
  body            text,
  media_id        text,
  media_url       text,
  wa_message_id   text unique,
  status          text not null default 'received'
                  check (status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  error           text,
  metadata        jsonb not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger messages_updated before update on messages for each row execute function set_updated_at();
create index messages_conversation_idx on messages (conversation_id, created_at);
create index messages_created_idx on messages (created_at);

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
create sequence order_number_seq start 1001;

create table orders (
  id              bigserial primary key,
  order_number    text not null unique default ('RV-' || nextval('order_number_seq')),
  customer_id     bigint not null references customers (id) on delete restrict,
  conversation_id bigint references conversations (id) on delete set null,
  status          text not null default 'pending_confirmation'
                  check (status in ('pending_confirmation', 'confirmed', 'processing', 'dispatched', 'delivered', 'cancelled')),
  order_type      text not null default 'retail' check (order_type in ('retail', 'wholesale')),
  payment_method  text not null check (payment_method in ('cod', 'bank_transfer')),
  payment_status  text not null default 'unpaid'
                  check (payment_status in ('unpaid', 'awaiting_verification', 'paid', 'refunded')),
  customer_name   text not null,
  phone           text not null,
  address         text not null,
  city            text not null,
  subtotal        numeric(12, 2) not null default 0,
  delivery_charge numeric(12, 2),
  total           numeric(12, 2) not null default 0,
  notes           text,
  courier         text,
  tracking_number text,
  stock_deducted  boolean not null default false,
  created_by      text not null default 'ai' check (created_by in ('ai', 'admin')),
  confirmed_at    timestamptz,
  dispatched_at   timestamptz,
  delivered_at    timestamptz,
  cancelled_at    timestamptz,
  paid_verified_by bigint references admin_users (id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- an order cannot be dispatched/delivered without first being confirmed
  check (status not in ('dispatched', 'delivered') or confirmed_at is not null),
  -- "paid" must be verified by an admin
  check (payment_status <> 'paid' or paid_verified_by is not null)
);
create trigger orders_updated before update on orders for each row execute function set_updated_at();
create index orders_customer_idx on orders (customer_id, created_at desc);
create index orders_status_idx on orders (status, created_at desc);
create index orders_created_idx on orders (created_at desc);

create table order_items (
  id           bigserial primary key,
  order_id     bigint not null references orders (id) on delete cascade,
  product_id   bigint references products (id) on delete set null,
  sku          text not null,
  product_name text not null,
  size         text,
  quantity     integer not null check (quantity > 0),
  unit_price   numeric(12, 2) not null check (unit_price >= 0),
  line_total   numeric(12, 2) not null check (line_total >= 0)
);
create index order_items_order_idx on order_items (order_id);
create index order_items_product_idx on order_items (product_id);

create table order_status_history (
  id          bigserial primary key,
  order_id    bigint not null references orders (id) on delete cascade,
  from_status text,
  to_status   text not null,
  changed_by  text not null,
  note        text,
  created_at  timestamptz not null default now()
);
create index order_status_history_order_idx on order_status_history (order_id, created_at);

-- ---------------------------------------------------------------------------
-- Wholesale leads
-- ---------------------------------------------------------------------------
create table wholesale_leads (
  id              bigserial primary key,
  customer_id     bigint not null references customers (id) on delete cascade,
  conversation_id bigint references conversations (id) on delete set null,
  business_name   text,
  contact_name    text,
  city            text,
  approx_quantity integer check (approx_quantity is null or approx_quantity > 0),
  categories      text,
  contact_number  text,
  notes           text,
  status          text not null default 'new' check (status in ('new', 'contacted', 'negotiating', 'won', 'lost')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger wholesale_leads_updated before update on wholesale_leads for each row execute function set_updated_at();
create index wholesale_leads_status_idx on wholesale_leads (status, created_at desc);

-- ---------------------------------------------------------------------------
-- Human handover
-- ---------------------------------------------------------------------------
create table human_handover (
  id              bigserial primary key,
  conversation_id bigint not null references conversations (id) on delete cascade,
  customer_id     bigint not null references customers (id) on delete cascade,
  reason          text not null,
  category        text not null default 'other'
                  check (category in ('customer_request', 'complaint', 'refund_exchange', 'missing_info',
                                      'wholesale_negotiation', 'payment_verification', 'ai_error', 'admin', 'other')),
  triggered_by    text not null check (triggered_by in ('ai', 'keyword', 'admin', 'system')),
  status          text not null default 'active' check (status in ('active', 'resolved')),
  resolved_by     bigint references admin_users (id),
  resolved_at     timestamptz,
  created_at      timestamptz not null default now()
);
create unique index human_handover_one_active on human_handover (conversation_id) where status = 'active';
create index human_handover_status_idx on human_handover (status, created_at desc);

-- ---------------------------------------------------------------------------
-- Settings, notifications, logs
-- ---------------------------------------------------------------------------
create table automation_settings (
  key        text primary key,
  value      jsonb not null,
  updated_by bigint references admin_users (id),
  updated_at timestamptz not null default now()
);

create table admin_notifications (
  id              bigserial primary key,
  type            text not null,
  title           text not null,
  body            text,
  conversation_id bigint references conversations (id) on delete cascade,
  read_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index admin_notifications_unread_idx on admin_notifications (created_at desc) where read_at is null;

create table error_logs (
  id         bigserial primary key,
  source     text not null,
  message    text not null,
  context    jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index error_logs_created_idx on error_logs (created_at desc);

-- ---------------------------------------------------------------------------
-- Access control
-- The backend connects with the database owner role (DATABASE_URL). Row Level
-- Security is enabled on every table with NO policies, so Supabase's public
-- `anon` and `authenticated` API roles can neither read nor write any data.
-- ---------------------------------------------------------------------------
alter table admin_users          enable row level security;
alter table products             enable row level security;
alter table product_images       enable row level security;
alter table customers            enable row level security;
alter table conversations        enable row level security;
alter table messages             enable row level security;
alter table orders               enable row level security;
alter table order_items          enable row level security;
alter table order_status_history enable row level security;
alter table wholesale_leads      enable row level security;
alter table human_handover       enable row level security;
alter table automation_settings  enable row level security;
alter table admin_notifications  enable row level security;
alter table error_logs           enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
    execute 'revoke all on all sequences in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
    execute 'revoke all on all sequences in schema public from authenticated';
  end if;
end;
$$;
