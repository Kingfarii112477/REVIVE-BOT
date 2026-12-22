-- Social media import: the owner connects a Facebook Page and its Instagram account; new posts are fetched,
-- their photos and videos stored with Cloudinary, and the AI turns each post into a DRAFT product that the
-- owner checks and publishes. Drafts are never shown to customers or the AI agent.
create table if not exists social_accounts (
  id              bigserial primary key,
  platform        text not null check (platform in ('facebook', 'instagram')),
  external_id     text not null,
  name            text,
  username        text,
  page_id         text,                 -- the Facebook Page this account belongs to
  token_encrypted text not null,        -- AES-256-GCM, never returned by the API
  enabled         boolean not null default true,
  import_since    timestamptz not null,
  connected_by    bigint references admin_users(id) on delete set null,
  connected_at    timestamptz not null default now(),
  last_synced_at  timestamptz,
  last_error      text,
  unique (platform, external_id)
);

create table if not exists social_posts (
  id            bigserial primary key,
  account_id    bigint not null references social_accounts(id) on delete cascade,
  platform      text not null,
  external_id   text not null,
  permalink     text,
  caption       text,
  posted_at     timestamptz,
  media         jsonb not null default '[]',
  status        text not null default 'pending'
                check (status in ('pending', 'imported', 'merged', 'skipped', 'failed')),
  attempts      integer not null default 0,
  error         text,
  product_id    bigint references products(id) on delete set null,
  created_at    timestamptz not null default now(),
  processed_at  timestamptz,
  unique (platform, external_id)
);
create index if not exists social_posts_pending on social_posts (posted_at) where status = 'pending';

alter table products
  add column if not exists is_draft boolean not null default false,
  add column if not exists source   jsonb;
-- A draft is never live.
alter table products drop constraint if exists products_draft_not_active;
alter table products add constraint products_draft_not_active check (not (is_draft and active));
