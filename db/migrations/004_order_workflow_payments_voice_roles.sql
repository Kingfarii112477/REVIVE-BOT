-- 004: Easypaisa advance-payment order workflow, payment proofs with repeat-payment
-- protection, voice agent, delivery/activity logs and role-based permissions.
--
-- New orders use payment_method 'cod_advance': PKR <advance> delivery charge paid in
-- advance (Easypaisa, verified by an admin) + the full product price collected on delivery.
-- The database itself refuses the shortcuts the workflow forbids: no order summary before
-- the advance is verified, no confirmation without the customer's approval.

-- ---------------------------------------------------------------------------
-- Orders: 15-step workflow
-- ---------------------------------------------------------------------------
alter table orders drop constraint orders_status_check;
alter table orders drop constraint orders_check;
alter table orders drop constraint orders_payment_method_check;

-- Old statuses map onto the new workflow. Unconfirmed old drafts must now pay the advance.
update orders set status = case status
  when 'pending_confirmation' then 'payment_pending'
  when 'processing' then 'preparing_dispatch'
  else status end;

alter table orders
  alter column status set default 'new_inquiry',
  alter column payment_method set default 'cod_advance',
  alter column customer_name drop not null,
  alter column phone drop not null,
  alter column address drop not null,
  alter column city drop not null,
  add column whatsapp_number        text,
  add column province               text,
  add column postal_code            text,
  add column advance_amount         numeric(12, 2) check (advance_amount is null or advance_amount >= 0),
  add column cod_amount             numeric(12, 2) check (cod_amount is null or cod_amount >= 0),
  add column terms_sent_at          timestamptz,
  add column terms_accepted_at      timestamptz,
  add column payment_details_sent_at timestamptz,
  add column payment_verified_at    timestamptz,
  add column summary_sent_at        timestamptz,
  add column summary_version        integer not null default 0,
  add column summary_wa_message_id  text,
  add column summary_due            boolean not null default false,
  add column changes_requested_at   timestamptz,
  add column approved_at            timestamptz,
  add column approval_channel       text check (approval_channel in ('button', 'text', 'admin')),
  add column preparing_at           timestamptz,
  add column in_transit_at          timestamptz,
  add column returned_at            timestamptz,
  add column status_changed_at      timestamptz not null default now();

alter table orders add constraint orders_status_check check (status in (
  'new_inquiry', 'product_selected', 'details_pending', 'payment_pending', 'payment_verification',
  'payment_verified', 'summary_sent', 'awaiting_approval', 'confirmed', 'preparing_dispatch',
  'dispatched', 'in_transit', 'delivered', 'cancelled', 'returned'));

alter table orders add constraint orders_payment_method_check
  check (payment_method in ('cod_advance', 'cod', 'bank_transfer'));

-- Nothing leaves the shop before the customer confirmed.
alter table orders add constraint orders_dispatch_needs_confirmation
  check (status not in ('preparing_dispatch', 'dispatched', 'in_transit', 'delivered', 'returned') or confirmed_at is not null);

-- Advance-payment orders: the database enforces the order of the workflow.
alter table orders add constraint orders_advance_details_before_payment check (
  payment_method <> 'cod_advance'
  or status in ('new_inquiry', 'product_selected', 'details_pending', 'cancelled')
  or (customer_name is not null and phone is not null and address is not null and city is not null and province is not null));
alter table orders add constraint orders_advance_verified_before_summary check (
  payment_method <> 'cod_advance'
  or status not in ('payment_verified', 'summary_sent', 'awaiting_approval', 'confirmed', 'preparing_dispatch',
                    'dispatched', 'in_transit', 'delivered', 'returned')
  or payment_status in ('paid', 'refunded'));
alter table orders add constraint orders_advance_summary_recorded check (
  payment_method <> 'cod_advance' or status not in ('summary_sent', 'awaiting_approval') or summary_sent_at is not null);
alter table orders add constraint orders_advance_confirmed_needs_approval check (
  payment_method <> 'cod_advance'
  or status not in ('confirmed', 'preparing_dispatch', 'dispatched', 'in_transit', 'delivered', 'returned')
  or approved_at is not null);
alter table orders add constraint orders_advance_confirmed_reserves_stock check (
  payment_method <> 'cod_advance'
  or status not in ('confirmed', 'preparing_dispatch', 'dispatched', 'in_transit', 'delivered')
  or stock_deducted);

-- One order being put together per chat at a time (prevents duplicate orders).
create unique index orders_one_open_draft_per_conversation on orders (conversation_id)
  where conversation_id is not null and status in ('new_inquiry', 'product_selected', 'details_pending', 'payment_pending');

create index orders_status_changed_idx on orders (status, status_changed_at);

-- ---------------------------------------------------------------------------
-- Advance payments: one payment per order, a transaction reference can never be reused
-- ---------------------------------------------------------------------------
create table payments (
  id                   bigserial primary key,
  order_id             bigint not null unique references orders (id) on delete cascade,
  customer_id          bigint not null references customers (id) on delete cascade,
  method               text not null default 'easypaisa',
  expected_amount      numeric(12, 2) not null check (expected_amount >= 0),
  status               text not null default 'awaiting_proof'
                       check (status in ('awaiting_proof', 'submitted', 'verified', 'rejected')),
  transaction_ref      text,
  transaction_ref_norm text check (transaction_ref_norm is null or transaction_ref_norm ~ '^[A-Z0-9]{6,32}$'),
  ref_source           text check (ref_source in ('customer', 'screenshot', 'admin')),
  account_snapshot     jsonb not null default '{}',
  extracted            jsonb,
  submitted_at         timestamptz,
  verified_by          bigint references admin_users (id),
  verified_at          timestamptz,
  verified_amount      numeric(12, 2),
  verification_note    text,
  rejected_by          bigint references admin_users (id),
  rejected_at          timestamptz,
  rejection_reason     text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- verified only by a named admin, against a recorded transaction reference
  check (status <> 'verified' or (verified_by is not null and verified_at is not null and transaction_ref_norm is not null))
);
create trigger payments_updated before update on payments for each row execute function set_updated_at();
-- ONE NEW ORDER = ONE FRESH PAYMENT: a transaction reference belongs to exactly one order, forever.
create unique index payments_transaction_ref_unique on payments (transaction_ref_norm) where transaction_ref_norm is not null;
create index payments_status_idx on payments (status, created_at desc);

-- Payment screenshots: kept private (served only to signed-in admins), fingerprinted so a
-- screenshot used for one order is refused for any other.
create table payment_proofs (
  id                    bigserial primary key,
  payment_id            bigint not null references payments (id) on delete cascade,
  order_id              bigint not null references orders (id) on delete cascade,
  message_id            bigint references messages (id) on delete set null,
  wa_media_id           text,
  mime_type             text not null,
  bytes                 integer not null check (bytes > 0),
  sha256                text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  image                 bytea,
  extracted             jsonb,
  status                text not null default 'received' check (status in ('received', 'duplicate', 'not_a_receipt')),
  duplicate_of_order_id bigint references orders (id) on delete set null,
  purged_at             timestamptz,
  created_at            timestamptz not null default now()
);
create index payment_proofs_sha_idx on payment_proofs (sha256);
create index payment_proofs_payment_idx on payment_proofs (payment_id, created_at);

-- Auditable verification history.
create table payment_events (
  id         bigserial primary key,
  payment_id bigint references payments (id) on delete cascade,
  order_id   bigint references orders (id) on delete cascade,
  event      text not null,
  actor      text not null,
  detail     jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index payment_events_order_idx on payment_events (order_id, created_at);

-- ---------------------------------------------------------------------------
-- Product photos: viewing angle and "do not send automatically"
-- ---------------------------------------------------------------------------
alter table product_images
  add column angle    text check (angle in ('pair', 'side', 'front', 'back', 'top', 'sole', 'inside', 'detail', 'label', 'box', 'other')),
  add column excluded boolean not null default false;

-- ---------------------------------------------------------------------------
-- CRM / chat context
-- ---------------------------------------------------------------------------
alter table customers add column province text, add column postal_code text;
alter table conversations add column context jsonb not null default '{}';

alter table human_handover drop constraint human_handover_category_check;
alter table human_handover add constraint human_handover_category_check check (category in (
  'customer_request', 'complaint', 'refund_exchange', 'missing_info', 'wholesale_negotiation', 'payment_verification',
  'payment_dispute', 'order_issue', 'ai_error', 'admin', 'other'));

-- ---------------------------------------------------------------------------
-- Activity log for analytics (product interest, deliveries, voice usage, languages)
-- ---------------------------------------------------------------------------
create table activity_events (
  id              bigserial primary key,
  type            text not null,
  conversation_id bigint references conversations (id) on delete set null,
  customer_id     bigint references customers (id) on delete set null,
  product_id      bigint references products (id) on delete set null,
  order_id        bigint references orders (id) on delete set null,
  language        text,
  ok              boolean not null default true,
  value           numeric,
  detail          jsonb not null default '{}',
  created_at      timestamptz not null default now()
);
create index activity_events_type_idx on activity_events (type, created_at desc);
create index activity_events_created_idx on activity_events (created_at desc);

-- Voice: the result of the last real provider test per language. Voice replies are only
-- sent in languages that passed with the current text-to-speech model.
create table voice_language_tests (
  language          text primary key,
  status            text not null check (status in ('passed', 'partial', 'failed')),
  tts_model         text,
  stt_model         text,
  voice_name        text,
  sample_text       text,
  transcript        text,
  similarity        numeric,
  detected_language text,
  duration_sec      numeric,
  error             text,
  tested_by         bigint references admin_users (id),
  tested_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Team access: per-user permissions
-- ---------------------------------------------------------------------------
alter table admin_users
  add column permissions text[] not null default '{}',
  add column active boolean not null default true,
  add column created_by bigint references admin_users (id);

-- Who changed which setting, from what to what (payment details especially).
create table settings_audit (
  id         bigserial primary key,
  key        text not null,
  old_value  jsonb,
  new_value  jsonb,
  changed_by bigint references admin_users (id),
  created_at timestamptz not null default now()
);
create index settings_audit_key_idx on settings_audit (key, created_at desc);

-- ---------------------------------------------------------------------------
-- Access control for the new tables (same model as 001: backend only)
-- ---------------------------------------------------------------------------
alter table payments             enable row level security;
alter table payment_proofs       enable row level security;
alter table payment_events       enable row level security;
alter table activity_events      enable row level security;
alter table voice_language_tests enable row level security;
alter table settings_audit       enable row level security;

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
