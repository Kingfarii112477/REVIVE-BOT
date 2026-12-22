-- One business brain, up to five WhatsApp numbers.
-- Shared by every number: products, stock, prices, AI settings, automation, campaigns, team.
-- Kept apart per number: customers, conversations, messages, orders, campaign delivery.
-- Additive: no existing row is deleted. Everything that exists today belongs to account 1.

-- ---------------------------------------------------------------------------
-- WhatsApp accounts (five fixed slots). Tokens are AES-256-GCM encrypted by the server.
-- Account 1 uses the WHATSAPP_* environment variables until its credentials are saved here.
-- ---------------------------------------------------------------------------
create table whatsapp_accounts (
  id                   smallint primary key check (id between 1 and 5),
  name                 text not null check (length(name) between 1 and 60),
  phone_number_id      text unique check (phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id              text check (waba_id ~ '^[0-9]{5,30}$'),
  display_phone        text,
  verified_name        text,
  token_encrypted      text,
  token_hint           text,
  token_expires_at     timestamptz,
  app_secret_encrypted text,          -- only when this number belongs to another Meta app
  enabled              boolean not null default true,
  status               text not null default 'not_connected'
                       check (status in ('not_connected', 'connected', 'token_expired', 'blocked', 'error')),
  quality_rating       text,
  platform_status      text,
  consecutive_failures integer not null default 0,
  last_ok_at           timestamptz,
  last_checked_at      timestamptz,
  last_webhook_at      timestamptz,
  last_error           text,
  last_error_at        timestamptz,
  alerted_at           timestamptz,
  rate_limited_until   timestamptz,
  connected_by         bigint references admin_users (id) on delete set null,
  connected_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create trigger whatsapp_accounts_updated before update on whatsapp_accounts for each row execute function set_updated_at();
insert into whatsapp_accounts (id, name)
select n, 'WhatsApp ' || n from generate_series(1, 5) n;

-- ---------------------------------------------------------------------------
-- Customers, conversations and orders belong to exactly one account.
-- The same person writing to two numbers is two separate customer records.
-- Composite foreign keys make a conversation or order of another account impossible.
-- ---------------------------------------------------------------------------
alter table customers add column account_id smallint not null default 1 references whatsapp_accounts (id);
alter table customers alter column account_id drop default;
alter table customers drop constraint customers_wa_id_key;
alter table customers add constraint customers_account_wa_id_key unique (account_id, wa_id);
alter table customers add constraint customers_id_account_key unique (id, account_id);
create index customers_account_created_idx on customers (account_id, created_at desc);
create index customers_wa_id_idx on customers (wa_id);

alter table conversations add column account_id smallint not null default 1;
alter table conversations alter column account_id drop default;
alter table conversations add constraint conversations_customer_account_fkey
  foreign key (customer_id, account_id) references customers (id, account_id) on delete cascade;
create index conversations_account_last_msg_idx on conversations (account_id, last_message_at desc nulls last);

alter table orders add column account_id smallint not null default 1;
alter table orders alter column account_id drop default;
alter table orders add constraint orders_customer_account_fkey
  foreign key (customer_id, account_id) references customers (id, account_id) on delete restrict;
create index orders_account_created_idx on orders (account_id, created_at desc);

-- An alert about an account itself (alerts about a chat reach the account through the conversation).
alter table admin_notifications add column account_id smallint references whatsapp_accounts (id);

-- Promotional consent (opted_out already exists and always wins).
alter table customers
  add column marketing_opt_in_at     timestamptz,
  add column marketing_opt_in_source text;

-- ---------------------------------------------------------------------------
-- Inbox: assignment (with history) and internal notes. Message search.
-- ---------------------------------------------------------------------------
alter table conversations add column assigned_to bigint references admin_users (id) on delete set null;
create index conversations_assigned_idx on conversations (assigned_to) where assigned_to is not null;

create table conversation_assignments (
  id              bigserial primary key,
  conversation_id bigint not null references conversations (id) on delete cascade,
  assigned_to     bigint references admin_users (id) on delete set null,
  assigned_by     bigint references admin_users (id) on delete set null,
  created_at      timestamptz not null default now()
);
create index conversation_assignments_conv_idx on conversation_assignments (conversation_id, created_at desc);

create table conversation_notes (
  id              bigserial primary key,
  conversation_id bigint not null references conversations (id) on delete cascade,
  author_id       bigint references admin_users (id) on delete set null,
  author_name     text not null,
  body            text not null check (length(body) between 1 and 4000),
  created_at      timestamptz not null default now()
);
create index conversation_notes_conv_idx on conversation_notes (conversation_id, created_at);

create index messages_body_trgm on messages using gin (lower(body) gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- One stock, with a history line for every change (written by a trigger, so no code path can skip it).
-- The server passes who/why/which order and account in the transaction setting "revive.stock".
-- ---------------------------------------------------------------------------
create table inventory_movements (
  id             bigserial primary key,
  product_id     bigint references products (id) on delete set null,
  sku            text not null,
  change         integer not null,
  quantity_after integer not null,
  reason         text not null check (reason in
                 ('opening', 'created', 'sale', 'order_cancelled', 'order_returned', 'adjustment', 'import', 'social_import')),
  order_id       bigint references orders (id) on delete set null,
  account_id     smallint references whatsapp_accounts (id),
  actor          text,
  note           text,
  stock_alerted  boolean not null default false,
  created_at     timestamptz not null default now(),
  -- every sale names the WhatsApp account it came from
  check (reason not in ('sale', 'order_cancelled', 'order_returned') or account_id is not null)
);
create index inventory_movements_product_idx on inventory_movements (product_id, created_at desc);
create index inventory_movements_created_idx on inventory_movements (created_at desc);
create index inventory_movements_alert_idx on inventory_movements (id) where not stock_alerted and change < 0;

insert into inventory_movements (product_id, sku, change, quantity_after, reason, note, stock_alerted)
select id, sku, quantity, quantity, 'opening', 'Stock when the history started', true from products where quantity > 0;

create function log_stock_movement() returns trigger
language plpgsql as $$
declare
  ctx jsonb := coalesce(nullif(current_setting('revive.stock', true), '')::jsonb, '{}'::jsonb);
  delta integer := new.quantity - case when tg_op = 'INSERT' then 0 else old.quantity end;
begin
  if delta <> 0 then
    insert into inventory_movements (product_id, sku, change, quantity_after, reason, order_id, account_id, actor, note)
    values (new.id, new.sku, delta, new.quantity,
            coalesce(ctx->>'reason', case when tg_op = 'INSERT' then 'created' else 'adjustment' end),
            (ctx->>'order_id')::bigint, (ctx->>'account_id')::smallint, ctx->>'actor', ctx->>'note');
  end if;
  return null;
end;
$$;
create trigger products_stock_log after insert or update of quantity on products
  for each row execute function log_stock_movement();

-- ---------------------------------------------------------------------------
-- Campaigns: one shared campaign, sent through the chosen accounts, logged per recipient.
-- ---------------------------------------------------------------------------
create table campaigns (
  id                bigserial primary key,
  name              text not null check (length(name) between 2 and 120),
  template_name     text not null,
  template_language text not null,
  template_body     text,
  template_params   jsonb not null default '[]',
  header_image_url  text check (header_image_url is null or header_image_url ~ '^https://'),
  account_ids       smallint[] not null check (cardinality(account_ids) between 1 and 5),
  audience          jsonb not null default '{}',
  status            text not null default 'draft' check (status in ('draft', 'sending', 'paused', 'completed', 'cancelled')),
  consent_note      text,
  created_by        bigint references admin_users (id) on delete set null,
  launched_by       bigint references admin_users (id) on delete set null,
  launched_at       timestamptz,
  completed_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create trigger campaigns_updated before update on campaigns for each row execute function set_updated_at();

create table campaign_recipients (
  id          bigserial primary key,
  campaign_id bigint not null references campaigns (id) on delete cascade,
  account_id  smallint not null,
  customer_id bigint not null,
  wa_id       text not null,
  status      text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  message_id  bigint references messages (id) on delete set null,
  error       text,
  claimed_at  timestamptz,
  sent_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (campaign_id, wa_id),        -- one person never gets the same campaign twice, not even from two numbers
  foreign key (customer_id, account_id) references customers (id, account_id) on delete cascade
);
create index campaign_recipients_queue_idx on campaign_recipients (campaign_id, account_id, id) where status in ('pending', 'sending');
create index campaign_recipients_customer_idx on campaign_recipients (wa_id, sent_at desc);

-- ---------------------------------------------------------------------------
-- Versions of the shared configuration (payment details stay out: they have their own audit and password check).
-- ---------------------------------------------------------------------------
create table config_versions (
  id           bigserial primary key,
  changed_keys text[] not null,
  snapshot     jsonb not null,
  note         text,
  changed_by   bigint references admin_users (id) on delete set null,
  created_at   timestamptz not null default now()
);

-- Who did what: connecting numbers, team changes, campaigns, restores.
create table audit_log (
  id         bigserial primary key,
  actor_id   bigint references admin_users (id) on delete set null,
  actor      text,
  action     text not null,
  account_id smallint references whatsapp_accounts (id),
  target     text,
  detail     jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on audit_log (created_at desc);

-- ---------------------------------------------------------------------------
-- Team: more roles, and optional access to selected accounts only (null = all accounts).
-- ---------------------------------------------------------------------------
alter table admin_users drop constraint admin_users_role_check;
alter table admin_users add constraint admin_users_role_check
  check (role in ('owner', 'admin', 'agent', 'support', 'inventory', 'marketing'));
alter table admin_users add column account_ids smallint[]
  check (account_ids is null or (cardinality(account_ids) between 1 and 5 and account_ids <@ '{1,2,3,4,5}'::smallint[]));

-- ---------------------------------------------------------------------------
-- Access control (same model as 001: only the backend). Also covers the two tables of 007.
-- ---------------------------------------------------------------------------
alter table whatsapp_accounts        enable row level security;
alter table conversation_assignments enable row level security;
alter table conversation_notes       enable row level security;
alter table inventory_movements      enable row level security;
alter table campaigns                enable row level security;
alter table campaign_recipients      enable row level security;
alter table config_versions          enable row level security;
alter table audit_log                enable row level security;
alter table social_accounts          enable row level security;
alter table social_posts             enable row level security;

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
