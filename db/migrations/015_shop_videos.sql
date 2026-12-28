-- Video feed of the customer shop app and its WhatsApp channel (dashboard: Online shop > Videos & channel).
-- Additive: an older version of the app ignores both tables.
create table shop_videos (
  id            bigserial primary key,
  public_id     text not null unique,
  url           text not null,
  poster        text,
  width         integer,
  height        integer,
  duration_sec  numeric(8, 2),
  caption       text not null default '' check (length(caption) <= 1000),
  product_id    bigint references products(id) on delete set null,
  source        text not null default 'upload' check (source in ('upload', 'whatsapp')),
  file_hash     text unique, -- the same video forwarded twice is stored once
  hidden        boolean not null default false,
  added_by      text,
  created_at    timestamptz not null default now()
);
create index shop_videos_newest_idx on shop_videos (created_at desc, id desc);
create index shop_videos_product_idx on shop_videos (product_id) where product_id is not null;
alter table shop_videos enable row level security;

-- One row. No row = the standard channel link and no phone that may send videos.
create table shop_feed (
  id          smallint primary key default 1 check (id = 1),
  channel_url text not null default '',
  senders     text[] not null default '{}',
  updated_by  text,
  updated_at  timestamptz not null default now()
);
alter table shop_feed enable row level security;
