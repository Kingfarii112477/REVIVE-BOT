-- 016: Meta ads command center (dashboard: Meta ads). Read only: nothing here can change an ad.
-- Everything Meta reports is kept, so history stays when an ad is deleted or an account is disconnected.
-- Additive: an older version of the app ignores all of it.

-- A login that can read ad accounts. Several are possible (accounts of different businesses).
create table meta_connections (
  id               bigserial primary key,
  method           text not null check (method in ('facebook_login', 'token')),
  meta_user_id     text not null unique,
  name             text,
  app_id           text,
  token_encrypted  text not null,           -- AES-256-GCM, never returned by the API
  token_hint       text,
  token_expires_at timestamptz,             -- null = does not expire
  use_proof        boolean not null default true,
  status           text not null default 'connected' check (status in ('connected', 'expired', 'error')),
  last_error       text,
  connected_by     bigint references admin_users (id) on delete set null,
  connected_at     timestamptz not null default now(),
  alerted_at       timestamptz
);

create table meta_ad_accounts (
  id                 text primary key check (id ~ '^[0-9]+$'),   -- without "act_"
  connection_id      bigint references meta_connections (id) on delete set null,
  name               text,
  business_id        text,
  business_name      text,
  currency           text not null,
  timezone           text,
  account_status     integer,
  disable_reason     integer,
  amount_spent       numeric(16, 2),
  spend_cap          numeric(16, 2),          -- null = no limit set
  balance            numeric(16, 2),
  assets             jsonb not null default '{}', -- names Meta gives: {"pages": {"id": "name"}, "instagram": {"id": "username"}}
  enabled            boolean not null default true,
  history_from       date,                    -- first day whose numbers were fetched
  last_synced_at     timestamptz,
  full_synced_at     timestamptz,             -- last time the last 28 days were fetched again
  last_error         text,
  last_error_at      timestamptz,
  rate_limited_until timestamptz,
  created_at         timestamptz not null default now()
);

create table meta_campaigns (
  id               text primary key,
  account_id       text not null references meta_ad_accounts (id) on delete cascade,
  name             text not null,
  objective        text,
  status           text,
  effective_status text,
  daily_budget     numeric(16, 2),
  lifetime_budget  numeric(16, 2),
  budget_remaining numeric(16, 2),
  start_time       timestamptz,
  stop_time        timestamptz,
  created_time     timestamptz,
  issues           jsonb,
  synced_at        timestamptz not null default now()
);
create index meta_campaigns_account_idx on meta_campaigns (account_id);

create table meta_ad_sets (
  id                text primary key,
  account_id        text not null references meta_ad_accounts (id) on delete cascade,
  campaign_id       text not null references meta_campaigns (id) on delete cascade,
  name              text not null,
  status            text,
  effective_status  text,
  daily_budget      numeric(16, 2),
  lifetime_budget   numeric(16, 2),
  optimization_goal text,
  destination_type  text,
  whatsapp_number   text,                     -- digits, exactly as Meta has it for this ad set
  page_id           text,
  targeting         jsonb,
  learning_stage    text,
  start_time        timestamptz,
  end_time          timestamptz,
  issues            jsonb,
  synced_at         timestamptz not null default now()
);
create index meta_ad_sets_campaign_idx on meta_ad_sets (campaign_id);

create table meta_ads (
  id                text primary key,
  account_id        text not null references meta_ad_accounts (id) on delete cascade,
  campaign_id       text not null references meta_campaigns (id) on delete cascade,
  ad_set_id         text not null references meta_ad_sets (id) on delete cascade,
  name              text not null,
  status            text,
  effective_status  text,
  created_time      timestamptz,
  creative_id       text,
  object_type       text,
  page_id           text,
  instagram_user_id text,
  headline          text,
  body              text,
  call_to_action    text,
  link_url          text,
  video_id          text,
  image_url         text,
  thumbnail_url     text,
  preview_url       text,
  whatsapp_number   text,                     -- digits, only from the ad's own link
  issues            jsonb,
  reach_7d          bigint,
  impressions_7d    bigint,
  frequency_7d      numeric(10, 3),
  synced_at         timestamptz not null default now()
);
create index meta_ads_campaign_idx on meta_ads (campaign_id);
create index meta_ads_ad_set_idx on meta_ads (ad_set_id);

-- One row per ad and day (the day of the ad account's own time zone), in the ad account's currency.
create table meta_daily_insights (
  ad_id              text not null references meta_ads (id) on delete cascade,
  day                date not null,
  account_id         text not null references meta_ad_accounts (id) on delete cascade,
  campaign_id        text not null,
  ad_set_id          text not null,
  spend              numeric(16, 2) not null default 0,
  impressions        bigint not null default 0,
  reach              bigint not null default 0,  -- people of that day; days cannot be added up
  clicks             bigint not null default 0,
  link_clicks        bigint not null default 0,
  landing_page_views bigint not null default 0,
  conversations      bigint not null default 0,  -- messaging conversations started, as Meta counts them
  leads              bigint not null default 0,
  purchases          bigint not null default 0,
  purchase_value     numeric(16, 2) not null default 0,
  updated_at         timestamptz not null default now(),
  primary key (ad_id, day)
);
create index meta_daily_insights_day_idx on meta_daily_insights (day);

-- WhatsApp number the owner entered for an ad whose number Meta does not tell.
create table meta_ad_destinations (
  ad_id           text primary key references meta_ads (id) on delete cascade,
  whatsapp_number text not null check (whatsapp_number ~ '^[0-9]{8,15}$'),
  set_by          text,
  set_at          timestamptz not null default now()
);

-- A customer message that came from a tap on an ad or post (Meta's "referral" data). Never changed afterwards.
create table ad_touches (
  id              bigserial primary key,
  customer_id     bigint not null references customers (id) on delete cascade,
  conversation_id bigint references conversations (id) on delete set null,
  account_id      smallint not null references whatsapp_accounts (id),
  message_id      bigint not null unique references messages (id) on delete cascade,
  ad_id           text,                       -- null = a post, or Meta sent no id. No foreign key: the ad may not be synced yet
  source_type     text,
  source_id       text,
  source_url      text,
  headline        text,
  body            text,
  media_type      text,
  ctwa_clid       text,
  touched_at      timestamptz not null
);
create index ad_touches_customer_idx on ad_touches (customer_id, touched_at);
create index ad_touches_ad_idx on ad_touches (ad_id, touched_at);
create index ad_touches_time_idx on ad_touches (touched_at);

-- The purchase price at the time of the sale, so a later price change does not rewrite old profits.
alter table order_items add column unit_cost numeric(12, 2) check (unit_cost is null or unit_cost >= 0);
create function set_order_item_cost() returns trigger language plpgsql as $$
begin
  if new.unit_cost is null and new.product_id is not null then
    select purchase_price into new.unit_cost from products where id = new.product_id;
  end if;
  return new;
end $$;
create trigger order_items_cost before insert on order_items for each row execute function set_order_item_cost();

create table business_expenses (
  id         bigserial primary key,
  day        date not null,
  category   text not null,
  amount     numeric(14, 2) not null check (amount > 0),
  note       text,
  created_by text,
  created_at timestamptz not null default now()
);
create index business_expenses_day_idx on business_expenses (day);

-- One row. tracking_started_at: before this moment the app did not record which ad a customer came from.
create table meta_settings (
  id                    smallint primary key default 1 check (id = 1),
  tracking_started_at   timestamptz not null default now(),
  sync_minutes          integer not null default 60 check (sync_minutes between 30 and 1440),
  touch_window_days     integer not null default 30 check (touch_window_days between 1 and 365),
  daily_limit           numeric(14, 2) check (daily_limit > 0),
  weekly_budget         numeric(14, 2) check (weekly_budget > 0),
  monthly_budget        numeric(14, 2) check (monthly_budget > 0),
  cost_increase_percent integer not null default 40 check (cost_increase_percent between 10 and 500),
  no_result_spend       numeric(14, 2) not null default 1000 check (no_result_spend > 0),
  auto_reports          boolean not null default true,
  rates                 jsonb not null default '{}',   -- {"USD": {"rate": 280.5, "set_at": "..."}}: PKR for one unit
  updated_by            text,
  updated_at            timestamptz not null default now()
);
insert into meta_settings (id) values (1);

create table meta_alerts (
  id          bigserial primary key,
  kind        text not null,
  dedup       text not null unique,
  severity    text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  title       text not null,
  body        text,
  detail      jsonb not null default '{}',
  account_id  text,
  campaign_id text,
  created_at  timestamptz not null default now()
);
create index meta_alerts_time_idx on meta_alerts (created_at desc);

create table meta_reports (
  id          bigserial primary key,
  kind        text not null check (kind in ('daily', 'weekly', 'monthly', 'on_demand')),
  period_from date not null,
  period_to   date not null,
  metrics     jsonb not null,                 -- the numbers the report was written from
  content     jsonb,                          -- what the AI wrote; null = the AI could not answer
  error       text,
  created_by  text,
  created_at  timestamptz not null default now()
);
create unique index meta_reports_once_idx on meta_reports (kind, period_from, period_to) where kind <> 'on_demand';
create index meta_reports_time_idx on meta_reports (created_at desc);

create table meta_recommendations (
  id                  bigserial primary key,
  report_id           bigint references meta_reports (id) on delete set null,
  finding             text not null,
  campaign_id         text,
  ad_id               text,
  issue               text not null,
  evidence            text not null,          -- written by the app from real numbers, not by the AI
  possible_cause      text,
  improvement         text,
  expected_impact     text,
  success_measurement text,
  confidence          text not null check (confidence in ('high', 'medium', 'low')),
  status              text not null default 'open' check (status in ('open', 'trying', 'worked', 'did_not_work', 'dismissed')),
  outcome             text,
  updated_by          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table marketing_learnings (
  id          bigserial primary key,
  kind        text not null check (kind in ('worked', 'failed', 'learned', 'test_next', 'avoid')),
  body        text not null,
  evidence    text,
  source      text not null check (source in ('ai', 'team')),
  report_id   bigint references meta_reports (id) on delete set null,
  period_from date,
  period_to   date,
  created_by  text,
  created_at  timestamptz not null default now()
);
create index marketing_learnings_time_idx on marketing_learnings (created_at desc);

alter table meta_connections      enable row level security;
alter table meta_ad_accounts      enable row level security;
alter table meta_campaigns        enable row level security;
alter table meta_ad_sets          enable row level security;
alter table meta_ads              enable row level security;
alter table meta_daily_insights   enable row level security;
alter table meta_ad_destinations  enable row level security;
alter table ad_touches            enable row level security;
alter table business_expenses     enable row level security;
alter table meta_settings         enable row level security;
alter table meta_alerts           enable row level security;
alter table meta_reports          enable row level security;
alter table meta_recommendations  enable row level security;
alter table marketing_learnings   enable row level security;
