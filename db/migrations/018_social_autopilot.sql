-- Social autopilot: plans, posts and answers on the connected Facebook Page and its Instagram account.
-- Everything is off until the owner switches it on. An older version of the app ignores these tables.
alter table social_accounts add column if not exists scopes text[]; -- what Facebook really granted; null = connected before this was asked

create table social_autopilot (
  id          smallint primary key default 1 check (id = 1),
  enabled     boolean not null default false,
  auto_reply  boolean not null default false,
  reply_since timestamptz,          -- comments from before the switch was turned on get no automatic answer
  page_id     text,                 -- the Page the posts go to, when several are connected
  facebook    boolean not null default true,
  instagram   boolean not null default true,
  language    text not null default 'roman_urdu' check (language in ('roman_urdu', 'urdu', 'english')),
  show_price  boolean not null default true,
  slots       jsonb not null default '[{"time": "11:00", "kind": "product"}, {"time": "17:00", "kind": "engagement"}, {"time": "20:00", "kind": "reel"}]',
  report_time text not null default '22:00',
  updated_by  text,
  updated_at  timestamptz not null default now()
);
insert into social_autopilot (id) values (1);

-- One post. The text is the part above the facts; price, size and ID are added from the inventory when it goes out.
create table autopilot_posts (
  id          bigserial primary key,
  slot_key    text unique,          -- "2027-01-05 11:00": a slot is planned once. Null for the owner's own posts
  source      text not null default 'autopilot' check (source in ('autopilot', 'manual')),
  kind        text not null check (kind in ('product', 'engagement', 'campaign', 'reel')),
  status      text not null default 'planned' check (status in ('planned', 'publishing', 'published', 'partly', 'failed', 'cancelled')),
  publish_at  timestamptz not null,
  product_ids bigint[] not null default '{}',
  video_url   text,
  hook        text not null,
  written_by  text not null default 'ai' check (written_by in ('ai', 'template', 'owner')),
  final       jsonb,                -- exactly what was sent (texts, pictures); fixed at the first attempt
  note        text,
  created_by  text,
  created_at  timestamptz not null default now()
);
create index autopilot_posts_due_idx on autopilot_posts (publish_at) where status in ('planned', 'publishing');
create index autopilot_posts_newest_idx on autopilot_posts (publish_at desc);

create table autopilot_targets (
  id           bigserial primary key,
  post_id      bigint not null references autopilot_posts(id) on delete cascade,
  account_id   bigint references social_accounts(id) on delete set null,
  platform     text not null check (platform in ('facebook', 'instagram')),
  status       text not null default 'waiting' check (status in ('waiting', 'sending', 'published', 'failed')),
  attempts     integer not null default 0,
  started_at   timestamptz,         -- set before the first call: from then on the platform is asked first whether the post exists
  next_try_at  timestamptz,
  container_id text,                -- Instagram prepares a post before it is published
  external_id  text,
  permalink    text,
  error        text,
  published_at timestamptz,
  reach        integer,             -- null = Meta did not give the number
  likes        integer,
  comments     integer,
  shares       integer,
  saves        integer,
  measured_at  timestamptz,
  unique (post_id, platform)
);
create index autopilot_targets_external_idx on autopilot_targets (platform, external_id);

create table social_comments (
  id           bigserial primary key,
  account_id   bigint not null references social_accounts(id) on delete cascade,
  platform     text not null,
  external_id  text not null,
  on_post      text not null,       -- id of the post on the platform
  permalink    text,
  product_id   bigint references products(id) on delete set null,
  author_id    text,
  author       text,
  body         text not null,
  commented_at timestamptz not null,
  intent       text,
  status       text not null default 'new' check (status in ('new', 'replying', 'replied', 'review', 'ignored')),
  tries        integer not null default 0,
  started_at   timestamptz,
  reply        text,
  replied_by   text,                -- 'autopilot' or the team member
  replied_at   timestamptz,
  note         text,
  created_at   timestamptz not null default now(),
  unique (platform, external_id)
);
create index social_comments_open_idx on social_comments (commented_at desc) where status in ('new', 'review');
create index social_comments_newest_idx on social_comments (commented_at desc);

create table social_followers (
  account_id bigint not null references social_accounts(id) on delete cascade,
  day        date not null,
  followers  integer not null,
  primary key (account_id, day)
);
create table autopilot_reports (
  day        date primary key,
  body       jsonb not null,
  created_at timestamptz not null default now()
);

alter table social_autopilot  enable row level security;
alter table autopilot_posts   enable row level security;
alter table autopilot_targets enable row level security;
alter table social_comments   enable row level security;
alter table social_followers  enable row level security;
alter table autopilot_reports enable row level security;
