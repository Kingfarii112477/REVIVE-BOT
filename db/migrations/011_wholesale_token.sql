-- Wholesale orders: the AI sends the lot videos, then asks for a refundable token. When the customer likes the stock
-- the team books it with TCS and enters the tracking ID; the rest of the payment is asked for at that moment.
create table wholesale_videos (
  id            bigserial primary key,
  url           text not null,
  original_url  text,
  thumbnail_url text,
  public_id     text,
  duration_sec  numeric(8, 2),
  bytes         bigint,
  created_at    timestamptz not null default now()
);
alter table wholesale_videos enable row level security;

alter table wholesale_leads
  add column videos_sent_at  timestamptz,
  add column tracking_number text,
  -- none → requested (details sent) → submitted (customer sent proof) → received (team saw the money) → refunded (token only)
  add column token_status             text not null default 'none' check (token_status in ('none', 'requested', 'submitted', 'received', 'refunded')),
  add column token_amount             numeric(12, 2),
  add column token_reference          text,
  add column token_receipt            jsonb,
  add column token_note               text,
  add column token_updated_at         timestamptz,
  add column token_updated_by         text,
  add column balance_status           text not null default 'none' check (balance_status in ('none', 'requested', 'submitted', 'received')),
  add column balance_amount           numeric(12, 2),
  add column balance_reference        text,
  add column balance_receipt          jsonb,
  add column balance_note             text,
  add column balance_updated_at       timestamptz,
  add column balance_updated_by       text;
