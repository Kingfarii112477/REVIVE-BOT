-- The bot can run as short functions (Netlify) instead of one server that is always on.
-- Several copies may then work at the same time, so what used to be kept in memory is kept here.
-- Additive: an older version of the app keeps working with this database.

-- One row per chat that asked for an AI answer. "ticket" goes up with every customer message.
create table agent_queue (
  conversation_id bigint primary key references conversations (id) on delete cascade,
  ticket          bigint not null default 1,
  waiting         boolean not null default true,      -- a message has not been answered yet
  running_until   timestamptz,                        -- an answer is being written (renewed while it runs)
  requested_at    timestamptz not null default now()
);
create index agent_queue_waiting_idx on agent_queue (requested_at) where waiting;

-- A job that must not run twice at the same time.
create table job_locks (
  name         text primary key,
  locked_until timestamptz not null
);

-- Login attempts, counted across all running copies. The key is a hash, not the address itself.
create table rate_limits (
  key      text primary key,
  hits     integer not null,
  reset_at timestamptz not null
);

alter table agent_queue enable row level security;
alter table job_locks enable row level security;
alter table rate_limits enable row level security;
