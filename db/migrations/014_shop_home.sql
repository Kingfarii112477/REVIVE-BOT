-- Home page of the customer shop app: hero and sections, edited in the dashboard (Online shop).
-- One row. No row = the standard home page. Additive: an older version of the app ignores it.
create table shop_home (
  id         smallint primary key default 1 check (id = 1),
  content    jsonb not null,
  version    integer not null default 1,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table shop_home enable row level security;
