-- ============================================================================
--  00_base_schema.sql  —  RECONSTRUCTED core tables (dev/local only)
--  The production project's base tables are not in the numbered migration
--  files (those only add features + RLS). This file recreates the core
--  tables so the 01..28 files can be applied to a fresh LOCAL database.
--  Columns derived from lib/types.ts + the RPC function bodies (03/05) +
--  02_enable_rls table list. Later migrations add their own columns
--  (company_id, box/print columns, etc.) via `add column if not exists`.
--  NOT for production — production already has these tables.
-- ============================================================================

create table if not exists public.locations (
  location_id   integer generated always as identity primary key,
  location_name text    not null,
  active_status boolean not null default true
);

create table if not exists public.products (
  product_id          integer generated always as identity primary key,
  product_name        text not null,
  type                text,
  brand               text,
  model               text,
  stock_keeping_unit  text,
  unit_type           text,
  unit_of_measure     text,
  display_unit        text,
  pieces_per_box      integer,
  box_selling_price   numeric(12,2),
  reorder_level       integer,
  active_status       boolean not null default true,
  selling_price       numeric(12,2),
  buying_price        numeric(12,2),
  current_stock       integer,
  parent_product_id   integer references public.products(product_id),
  split_type          text,
  conversion_factor   numeric(12,4),
  meters_per_roll     numeric(12,2),
  supplier_item_name  text,
  image_url           text,
  created_at          timestamptz not null default now()
);

create table if not exists public.stock_by_location (
  product_id   integer not null references public.products(product_id) on delete cascade,
  location_id  integer not null references public.locations(location_id) on delete cascade,
  quantity     integer not null default 0,
  box_quantity integer not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (product_id, location_id)
);

create table if not exists public.suppliers (
  supplier_id   integer generated always as identity primary key,
  supplier_name text not null,
  phone         text,
  address       text,
  notes         text,
  active_status boolean not null default true
);

create table if not exists public.product_components (
  component_id         integer generated always as identity primary key,
  product_id           integer not null references public.products(product_id) on delete cascade,
  component_product_id integer not null references public.products(product_id) on delete cascade,
  quantity             numeric(12,3) not null default 1,
  choice_group         text
);

create table if not exists public.stock_requests (
  request_id       bigint generated always as identity primary key,
  product_id       integer not null references public.products(product_id) on delete cascade,
  request_type     text,
  quantity         integer not null default 0,
  from_location_id integer references public.locations(location_id),
  to_location_id   integer references public.locations(location_id),
  notes            text,
  status           text not null default 'PENDING',
  requested_at     timestamptz not null default now(),
  approved_at      timestamptz
);

create table if not exists public.stock_movements (
  movement_id      bigint generated always as identity primary key,
  product_id       integer not null references public.products(product_id) on delete cascade,
  from_location_id integer references public.locations(location_id),
  to_location_id   integer references public.locations(location_id),
  quantity         integer not null,
  movement_type    text not null,
  reason           text,
  notes            text,
  movement_at      timestamptz not null default now()
);

create table if not exists public.sales (
  sale_id      bigint generated always as identity primary key,
  sale_date    date not null default current_date,
  performed_by text,
  location_id  integer references public.locations(location_id),
  total_amount numeric(12,2) not null default 0,
  item_count   integer not null default 0,
  notes        text,
  status       text not null default 'COMPLETED',
  created_at   timestamptz not null default now()
);

create table if not exists public.sale_items (
  id           bigint generated always as identity primary key,
  sale_id      bigint not null references public.sales(sale_id) on delete cascade,
  product_id   integer references public.products(product_id),
  product_name text,
  quantity     numeric(12,3) not null default 0,
  unit         text,
  unit_price   numeric(12,2),
  cost_price   numeric(12,2),
  line_total   numeric(12,2),
  created_at   timestamptz not null default now()
);

create table if not exists public.withdrawals (
  withdrawal_id   bigint generated always as identity primary key,
  withdrawal_date date not null default current_date,
  amount          numeric(12,2) not null,
  reason          text,
  performed_by    text,
  created_at      timestamptz not null default now()
);

create table if not exists public.purchases (
  purchase_id       bigint generated always as identity primary key,
  supplier_id       integer references public.suppliers(supplier_id),
  supplier_name_raw text,
  purchase_date     date,
  total_amount      numeric(12,2),
  notes             text,
  status            text not null default 'COMPLETED',
  bill_image_url    text,
  created_at        timestamptz not null default now()
);

create table if not exists public.purchase_items (
  id               bigint generated always as identity primary key,
  purchase_id      bigint not null references public.purchases(purchase_id) on delete cascade,
  product_id       integer references public.products(product_id),
  product_name_raw text,
  quantity         numeric(12,3) not null default 0,
  unit_price       numeric(12,2),
  total_price      numeric(12,2),
  location_id      integer references public.locations(location_id)
);

create table if not exists public.app_users (
  user_id       integer generated always as identity primary key,
  full_name     text not null,
  email         text,
  role          text not null default 'staff',
  active_status boolean not null default true,
  pin           text,
  created_at    timestamptz not null default now()
);
