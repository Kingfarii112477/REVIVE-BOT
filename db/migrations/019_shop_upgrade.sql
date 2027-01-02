-- Shop upgrade: feature switches, counts of what customers look at, sneaker battles, reviews, the REVIVE Club with login codes,
-- points and rewards, the photo search and messages to other tools. Only adds: an older version of the app keeps working.

create table shop_features (
  id         boolean primary key default true check (id),
  settings   jsonb not null default '{}',
  updated_by text,
  updated_at timestamptz not null default now()
);

-- How often something happened on a day. No row belongs to a person.
create table shop_daily (
  day   date not null,
  event text not null check (length(event) <= 24),
  sku   text not null default '' check (length(sku) <= 60),
  n     integer not null default 0,
  primary key (day, event, sku)
);
create table shop_searches (
  day   date not null,
  term  text not null check (length(term) <= 40),
  n     integer not null default 0,
  empty integer not null default 0, -- how often nothing was found
  primary key (day, term)
);

-- Price changes, to show a real earlier price and nothing else.
create table product_price_changes (
  id         bigserial primary key,
  product_id bigint not null references products (id) on delete cascade,
  old_price  numeric(12, 2) not null,
  new_price  numeric(12, 2) not null,
  changed_at timestamptz not null default now()
);
create index product_price_changes_idx on product_price_changes (product_id, changed_at desc);
create function note_price_change() returns trigger language plpgsql as $$
begin
  insert into product_price_changes (product_id, old_price, new_price) values (new.id, old.price, new.price);
  return null;
end $$;
create trigger products_price_change after update of price on products for each row
  when (old.price is not null and new.price is not null and old.price <> new.price) execute function note_price_change();

create table shop_battles (
  id         bigserial primary key,
  day        date not null,
  place      smallint not null,
  a          jsonb not null, -- { sku, name, image, price } as it was that day: the pair may be sold later
  b          jsonb not null,
  votes_a    integer not null default 0,
  votes_b    integer not null default 0,
  hidden     boolean not null default false,
  created_at timestamptz not null default now(),
  unique (day, place)
);
create table shop_votes (
  battle_id  bigint not null references shop_battles (id) on delete cascade,
  voter      text not null,
  net        text not null, -- one-way code of the internet address, different every day
  choice     char(1) not null check (choice in ('a', 'b')),
  created_at timestamptz not null default now(),
  primary key (battle_id, voter)
);
create index shop_votes_net_idx on shop_votes (battle_id, net);

create table shop_members (
  id            bigserial primary key,
  wa_id         text not null unique,
  name          text,
  referral_code text not null unique,
  referred_by   bigint references shop_members (id) on delete set null,
  blocked       boolean not null default false,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);
create index shop_members_referred_idx on shop_members (referred_by);
-- The shop makes a request, the customer sends it from WhatsApp, the chat answers with a code that only works with that request.
create table shop_logins (
  request    text primary key,
  wa_id      text,
  name       text,
  code_hash  text,
  tries      smallint not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table shop_sessions (
  token_hash text primary key,
  member_id  bigint not null references shop_members (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index shop_sessions_member_idx on shop_sessions (member_id);

create table shop_points (
  id         bigserial primary key,
  member_id  bigint not null references shop_members (id) on delete cascade,
  kind       text not null check (kind in ('purchase', 'referral', 'reversal', 'reward', 'refund', 'expired', 'team')),
  points     integer not null check (points <> 0),
  order_id   bigint references orders (id) on delete set null,
  ref        text not null unique, -- what it is for: the same thing can never count twice
  note       text,
  expires_at timestamptz,
  created_by text not null default 'system',
  created_at timestamptz not null default now()
);
create index shop_points_member_idx on shop_points (member_id, created_at desc);
-- Orders whose points belonged to an account that was deleted: joining again must not give them a second time.
create table shop_counted_orders (
  order_id bigint primary key references orders (id) on delete cascade
);
create table shop_rewards (
  id         bigserial primary key,
  title      text not null check (length(title) between 2 and 80),
  detail     text check (length(detail) <= 300),
  points     integer not null check (points > 0),
  discount   integer not null default 0 check (discount >= 0), -- PKR off the next order, given by the team
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create table shop_redemptions (
  id         bigserial primary key,
  member_id  bigint not null references shop_members (id) on delete cascade,
  reward_id  bigint references shop_rewards (id) on delete set null,
  title      text not null,
  points     integer not null,
  discount   integer not null default 0,
  code       text not null unique,
  status     text not null default 'open' check (status in ('open', 'used', 'cancelled')),
  expires_at timestamptz not null,
  closed_by  text,
  closed_at  timestamptz,
  created_at timestamptz not null default now()
);
create index shop_redemptions_member_idx on shop_redemptions (member_id, created_at desc);

create table shop_reviews (
  id           bigserial primary key,
  member_id    bigint references shop_members (id) on delete set null,
  order_id     bigint references orders (id) on delete set null,
  sku          text not null,
  product_name text not null,
  brand        text,
  size         text,
  verified     boolean not null,
  display_name text not null check (length(display_name) <= 40),
  rating       smallint not null check (rating between 1 and 5),
  body         text not null check (length(body) <= 800),
  photo_url    text,
  photo_id     text,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reports      integer not null default 0,
  reply        text check (length(reply) <= 400),
  decided_by   text,
  decided_at   timestamptz,
  created_at   timestamptz not null default now(),
  unique (member_id, sku)
);
create index shop_reviews_status_idx on shop_reviews (status, created_at desc);

-- What the photo search knows about OUR photos: numbers, no pictures.
create table product_looks (
  product_id bigint not null references products (id) on delete cascade,
  url        text not null,
  look       bytea,
  failed     text,
  made_at    timestamptz not null default now(),
  primary key (product_id, url)
);

-- Messages to other tools (n8n, Make, Google Sheets ...), signed.
create table automation_hooks (
  id         bigserial primary key,
  name       text not null check (length(name) between 1 and 60),
  url        text not null,
  secret     text not null, -- encrypted
  events     text[] not null,
  active     boolean not null default true,
  last_ok_at timestamptz,
  last_error text,
  created_by text,
  created_at timestamptz not null default now()
);
create table automation_outbox (
  id         bigserial primary key,
  hook_id    bigint not null references automation_hooks (id) on delete cascade,
  event      text not null,
  ref        text not null,
  payload    jsonb not null,
  tries      smallint not null default 0,
  next_at    timestamptz not null default now(),
  sent_at    timestamptz,
  failed_at  timestamptz,
  error      text,
  created_at timestamptz not null default now(),
  unique (hook_id, ref)
);
create index automation_outbox_due_idx on automation_outbox (next_at) where sent_at is null and failed_at is null;

do $$
declare t text;
begin
  foreach t in array array['shop_features', 'shop_daily', 'shop_searches', 'product_price_changes', 'shop_battles', 'shop_votes', 'shop_members',
    'shop_logins', 'shop_sessions', 'shop_points', 'shop_counted_orders', 'shop_rewards', 'shop_redemptions', 'shop_reviews', 'product_looks', 'automation_hooks', 'automation_outbox'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- "44 2/3" was torn apart at the slash by the file import ("44 2" and "3"). Put back together, in exactly these cases only.
update products set sizes = array(
  select case when s ~* '^(eur?\s*)?[0-9]{2}\s+[12]$' then s || '/3' else s end from unnest(sizes) with ordinality u (s, n) where s <> '3' order by n)
 where '3' = any (sizes) and exists (select 1 from unnest(sizes) s where s ~* '^(eur?\s*)?[0-9]{2}\s+[12]$');
