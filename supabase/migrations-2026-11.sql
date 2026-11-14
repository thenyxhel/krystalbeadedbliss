-- ═══════════════════════════════════════════════════════════════════════════
--  2026-11 — delivery confirmation, sales seasons, WhatsApp, hand-set prices
--
--  WHAT THIS IS FOR
--  ────────────────
--  Everything here also lives in schema.sql, which remains the single source
--  of truth and is safe to run whole on an empty project. This file exists
--  for the OTHER case: a database that already has orders in it, where you
--  want only what changed. It is idempotent — safe to run twice.
--
--  Paste it into Dashboard → SQL Editor and run it.
--
--  AFTER RUNNING IT
--  ────────────────
--  1. Redeploy the email function, which now sends the delivered mail:
--       supabase functions deploy notify --no-verify-jwt
--  2. WhatsApp stays switched off until its secrets exist. See the
--     "WHATSAPP SETUP" block at the bottom of schema.sql.
-- ═══════════════════════════════════════════════════════════════════════════

-- Delta applied 2026-11-14. Every statement here also lives in
-- supabase/schema.sql, which stays the single idempotent source of truth.

-- ── Columns and constraints ──────────────────────────────────────────────
alter table products add column if not exists sale_price integer;
alter table products drop constraint if exists products_sale_price_check;
alter table products add constraint products_sale_price_check
  check (sale_price is null or (sale_price >= 0 and sale_price < price));

alter table products drop constraint if exists products_category_check;
alter table products add constraint products_category_check
  check (category in ('bracelet','necklace','earrings','set','watch','keychain','bagcharm','others'));

alter table custom_orders drop constraint if exists custom_orders_piece_type_check;
alter table custom_orders add constraint custom_orders_piece_type_check
  check (piece_type in ('bracelet','necklace','earrings','set','watch','keychain','bagcharm','others'));

alter table orders        add column if not exists delivery_free boolean not null default false;
alter table custom_orders add column if not exists delivery_free boolean not null default false;

-- The flat fee charged outside Lagos. It lives in custom_config -- the one row
-- the storefront already reads and place_order() already prices from -- so the
-- figure quoted at checkout and the figure charged cannot drift apart, and so
-- changing it is an edit in the admin panel rather than another migration.
alter table custom_config add column if not exists delivery_fee integer not null default 2000;
alter table custom_config drop constraint if exists custom_config_delivery_fee_check;
alter table custom_config add constraint custom_config_delivery_fee_check
  check (delivery_fee >= 0);

-- The existing single config row predates the column, so the DEFAULT above
-- applies to new rows only. Set it on the row that is already there, without
-- disturbing a value an admin may since have edited.
update custom_config set delivery_fee = 2000 where coalesce(delivery_fee, 0) = 0;

-- `orders` has carried delivery_fee since the beginning; custom_orders has not.
-- It needs one so the breakdown behind estimated_price stays recoverable --
-- estimated_price is the all-in figure, and without this there is no way to
-- tell a 12,000 piece delivered free from a 10,000 piece plus 2,000.
alter table custom_orders add column if not exists delivery_fee integer not null default 0;
alter table custom_orders drop constraint if exists custom_orders_delivery_fee_check;
alter table custom_orders add constraint custom_orders_delivery_fee_check
  check (delivery_fee >= 0);
alter table orders        add column if not exists delivered_at          timestamptz;
alter table custom_orders add column if not exists delivered_at          timestamptz;
alter table orders        add column if not exists delivery_photo_path   text;
alter table custom_orders add column if not exists delivery_photo_path   text;
alter table orders        add column if not exists delivery_confirmed_at timestamptz;
alter table custom_orders add column if not exists delivery_confirmed_at timestamptz;
alter table orders        add column if not exists delivery_note         text;
alter table custom_orders add column if not exists delivery_note         text;

drop function if exists place_order(text,text,text,text,text,jsonb,text,text,boolean,text,text);
drop function if exists place_custom_order(text,text,text,text,text,text,text,text[],text,text[],integer,text,text,boolean,text,text);
create or replace function place_order(
  p_customer_name text,
  p_email         text,
  p_phone         text,
  p_address       text,
  p_state         text,
  p_items         jsonb,          -- [{"product_id":"uuid","quantity":2}, ...]
  p_receipt_path  text,
  p_notes         text default null,
  p_is_gift         boolean default false,
  p_recipient_name  text    default null,
  p_gift_note       text    default null
)
returns table (order_number text, total integer)
language plpgsql
volatile
security definer
set search_path = public
as $fn$
declare
  v_item         jsonb;
  v_product      products%rowtype;
  v_qty          integer;
  v_subtotal     integer := 0;
  v_lines        jsonb := '[]'::jsonb;
  v_unit         integer;        -- what this line is actually charged at
  v_delivery_fee integer := 0;
  v_free_delivery boolean;
  v_number       text;
begin
  -- ── Validate the customer ────────────────────────────────────────────────
  if length(trim(coalesce(p_customer_name,''))) < 2 then
    raise exception 'Please enter your full name.' using errcode = '22000';
  end if;
  if coalesce(p_email,'') !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Please enter a valid email address.' using errcode = '22000';
  end if;
  if length(regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g')) < 10 then
    raise exception 'Please enter a valid phone number.' using errcode = '22000';
  end if;
  if length(trim(coalesce(p_address,''))) < 8 then
    raise exception 'Please enter a complete delivery address.' using errcode = '22000';
  end if;
  if length(trim(coalesce(p_state,''))) < 2 then
    raise exception 'Please enter your state.' using errcode = '22000';
  end if;
  if coalesce(p_receipt_path,'') = '' then
    raise exception 'A payment receipt is required.' using errcode = '22000';
  end if;
  if coalesce(p_is_gift, false) then
    if length(trim(coalesce(p_recipient_name,''))) < 2 then
      raise exception 'Please enter the recipient''s name.' using errcode = '22000';
    end if;
    if length(coalesce(p_gift_note,'')) > 500 then
      raise exception 'Gift notes are limited to 500 characters.' using errcode = '22000';
    end if;
  end if;

  -- ── Validate the basket ──────────────────────────────────────────────────
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty.' using errcode = '22000';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'That is too many different items for one order.' using errcode = '22000';
  end if;

  -- ── Price every line from the database, never from the request ───────────
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item ->> 'quantity')::int, 0);

    if v_qty < 1 or v_qty > 20 then
      raise exception 'Quantity must be between 1 and 20.' using errcode = '22000';
    end if;

    select * into v_product
      from products
     where id = (v_item ->> 'product_id')::uuid
     for update;                                  -- lock the row: no oversell

    if not found then
      raise exception 'One of the items in your cart no longer exists.' using errcode = '22000';
    end if;
    if not v_product.available then
      raise exception '% is no longer available.', v_product.name using errcode = '22000';
    end if;
    if v_product.stock < v_qty then
      raise exception 'Only % of "%" left in stock.', v_product.stock, v_product.name using errcode = '22000';
    end if;

    -- A hand-set sale price wins, and the full price is recorded beside it so
    -- the receipt can show what was saved. The browser never says which
    -- applies: it sends ids and quantities, and this decides.
    v_unit := case
                when v_product.sale_price is not null and v_product.sale_price < v_product.price
                  then v_product.sale_price
                else v_product.price
              end;

    v_subtotal := v_subtotal + (v_unit * v_qty);

    v_lines := v_lines || jsonb_build_object(
      'product_id', v_product.id,
      'name',       v_product.name,
      'price',      v_unit,                -- price as charged, frozen here
      -- Null unless this line was discounted, so an order placed at full
      -- price carries no misleading "was" figure.
      'full_price', case when v_unit < v_product.price then v_product.price end,
      'quantity',   v_qty,
      'image',      coalesce(v_product.images[1], null)
    );

    update products
       set stock = stock - v_qty
     where id = v_product.id;
  end loop;

  -- ── Delivery ─────────────────────────────────────────────────────────────
  -- Free anywhere in Lagos, a flat fee everywhere else.
  --
  -- The amount is read out of custom_config rather than written here, for the
  -- same reason the bead prices are: it is a number the shop changes, and a
  -- number the shop changes does not belong in a function definition. Reading
  -- it server-side also means the browser cannot pick its own delivery fee --
  -- the figure shown at checkout is a quote, and this is the charge.
  --
  -- `delivery_free` still records WHY the fee is what it is. For a Lagos order
  -- the fee is 0 because delivery is free; a 0 with delivery_free = false
  -- would mean nobody has priced it, which is what older orders look like.
  v_free_delivery := lower(trim(p_state)) like '%lagos%';

  if v_free_delivery then
    v_delivery_fee := 0;
  else
    select coalesce(c.delivery_fee, 0) into v_delivery_fee from custom_config c limit 1;
    v_delivery_fee := coalesce(v_delivery_fee, 0);
  end if;

  v_number := generate_order_number();

  insert into orders (
    order_number, customer_name, email, phone, address, state,
    items, subtotal, delivery_fee, delivery_free, total, payment_receipt_path, status, notes,
    is_gift, recipient_name, gift_note
  ) values (
    v_number, trim(p_customer_name), lower(trim(p_email)), trim(p_phone),
    trim(p_address), trim(p_state),
    v_lines, v_subtotal, v_delivery_fee, v_free_delivery, v_subtotal + v_delivery_fee,
    p_receipt_path, 'pending', nullif(trim(coalesce(p_notes,'')), ''),
    coalesce(p_is_gift, false),
    case when coalesce(p_is_gift, false) then trim(p_recipient_name) end,
    case when coalesce(p_is_gift, false) then nullif(trim(coalesce(p_gift_note,'')), '') end
  );

  return query select v_number, v_subtotal + v_delivery_fee;
end;
$fn$;

revoke all on function place_order(text,text,text,text,text,jsonb,text,text,boolean,text,text) from public;
grant execute on function place_order(text,text,text,text,text,jsonb,text,text,boolean,text,text) to anon, authenticated;


-- ═══ PLACE CUSTOM ORDER ════════════════════════════════════════════════════
-- Same principle: the estimate is derived from custom_config on the server.

create or replace function place_custom_order(
  p_customer_name text,
  p_email         text,
  p_phone         text,
  p_address       text,
  p_state         text,
  p_piece_type    text,
  p_style         text,
  p_bead_types    text[],
  p_color         text,
  p_charms        text[],
  p_quantity      integer,
  p_receipt_path  text,
  p_notes         text default null,
  p_is_gift         boolean default false,
  p_recipient_name  text    default null,
  p_gift_note       text    default null
)
returns table (order_number text, estimated_price integer)
language plpgsql
volatile
security definer
set search_path = public
as $fn$
declare
  v_cfg    custom_config%rowtype;
  v_base   integer;
  v_extra  integer := 0;
  v_name   text;
  v_total  integer;
  v_fee    integer := 0;
  v_free   boolean;
  v_number text;
begin
  if length(trim(coalesce(p_customer_name,''))) < 2 then
    raise exception 'Please enter your full name.' using errcode = '22000';
  end if;
  if coalesce(p_email,'') !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Please enter a valid email address.' using errcode = '22000';
  end if;
  if length(regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g')) < 10 then
    raise exception 'Please enter a valid phone number.' using errcode = '22000';
  end if;
  if length(trim(coalesce(p_address,''))) < 8 then
    raise exception 'Please enter a complete delivery address.' using errcode = '22000';
  end if;
  if length(trim(coalesce(p_state,''))) < 2 then
    raise exception 'Please enter your state.' using errcode = '22000';
  end if;
  if coalesce(p_receipt_path,'') = '' then
    raise exception 'A payment receipt is required.' using errcode = '22000';
  end if;
  if coalesce(p_is_gift, false) then
    if length(trim(coalesce(p_recipient_name,''))) < 2 then
      raise exception 'Please enter the recipient''s name.' using errcode = '22000';
    end if;
    if length(coalesce(p_gift_note,'')) > 500 then
      raise exception 'Gift notes are limited to 500 characters.' using errcode = '22000';
    end if;
  end if;
  if p_piece_type not in ('bracelet','necklace','earrings','set','watch','keychain','bagcharm') then
    raise exception 'Please choose a piece type.' using errcode = '22000';
  end if;
  if p_style not in ('beaded','chains','both') then
    raise exception 'Please choose beaded, chains, or both.' using errcode = '22000';
  end if;

  -- Beads are only required on a piece that actually has beads. A chains-only
  -- keychain has no bead type to choose, and demanding one would be nonsense.
  if p_style in ('beaded','both')
     and (p_bead_types is null or array_length(p_bead_types, 1) is null) then
    raise exception 'Please choose at least one bead type.' using errcode = '22000';
  end if;
  if coalesce(p_quantity, 0) < 1 or p_quantity > 20 then
    raise exception 'Quantity must be between 1 and 20.' using errcode = '22000';
  end if;

  select * into v_cfg from custom_config limit 1;
  if not found then
    raise exception 'The custom builder is not configured yet.' using errcode = '22000';
  end if;

  v_base := coalesce((v_cfg.base_prices ->> p_piece_type)::int, 0);

  -- Bead surcharges — unknown names are rejected rather than silently free.
  if p_bead_types is not null then
    foreach v_name in array p_bead_types loop
      if not exists (select 1 from jsonb_array_elements(v_cfg.bead_types) b
                      where b ->> 'name' = v_name) then
        raise exception 'Unknown bead type: %', v_name using errcode = '22000';
      end if;
      v_extra := v_extra + coalesce((
        select (b ->> 'price_modifier')::int
          from jsonb_array_elements(v_cfg.bead_types) b
         where b ->> 'name' = v_name limit 1), 0);
    end loop;
  end if;

  -- Charm surcharges.
  if p_charms is not null then
    foreach v_name in array p_charms loop
      if not exists (select 1 from jsonb_array_elements(v_cfg.charm_types) c
                      where c ->> 'name' = v_name) then
        raise exception 'Unknown charm: %', v_name using errcode = '22000';
      end if;
      v_extra := v_extra + coalesce((
        select (c ->> 'price')::int
          from jsonb_array_elements(v_cfg.charm_types) c
         where c ->> 'name' = v_name limit 1), 0);
    end loop;
  end if;

  if p_color is not null and p_color <> ''
     and not exists (select 1 from jsonb_array_elements(v_cfg.colors) c
                      where c ->> 'name' = p_color) then
    raise exception 'Unknown colour: %', p_color using errcode = '22000';
  end if;

  -- Same delivery rule as place_order(): free in Lagos, the configured flat
  -- fee everywhere else. v_cfg is the custom_config row this function already
  -- loaded to price the beads, so the fee costs nothing extra to read.
  v_free := lower(trim(coalesce(p_state, ''))) like '%lagos%';
  v_fee  := case when v_free then 0 else coalesce(v_cfg.delivery_fee, 0) end;

  -- estimated_price is the all-in figure, matching orders.total, so every
  -- place that already displays it stays right. custom_orders.delivery_fee
  -- keeps the breakdown for the emails and the admin panel.
  v_total  := (v_base + v_extra) * p_quantity + v_fee;
  v_number := generate_order_number();

  insert into custom_orders (
    order_number, customer_name, email, phone, address, state, piece_type, configuration,
    estimated_price, delivery_fee, payment_receipt_path, status, delivery_free,
    is_gift, recipient_name, gift_note
  ) values (
    v_number, trim(p_customer_name), lower(trim(p_email)), trim(p_phone),
    trim(p_address), trim(p_state), p_piece_type,
    jsonb_build_object(
      'style',      p_style,
      'bead_types', to_jsonb(coalesce(p_bead_types, '{}'::text[])),
      'color',      p_color,
      'charms',     to_jsonb(coalesce(p_charms, '{}'::text[])),
      'quantity',   p_quantity,
      'notes',      nullif(trim(coalesce(p_notes,'')), '')
    ),
    v_total, v_fee, p_receipt_path, 'pending',
    v_free,
    coalesce(p_is_gift, false),
    case when coalesce(p_is_gift, false) then trim(p_recipient_name) end,
    case when coalesce(p_is_gift, false) then nullif(trim(coalesce(p_gift_note,'')), '') end
  );

  return query select v_number, v_total;
end;
$fn$;

revoke all on function place_custom_order(text,text,text,text,text,text,text,text[],text,text[],integer,text,text,boolean,text,text) from public;
grant execute on function place_custom_order(text,text,text,text,text,text,text,text[],text,text[],integer,text,text,boolean,text,text) to anon, authenticated;

-- A much older ten-argument place_custom_order is still in this database from
-- a previous schema. It predates address, state and delivery_free, so an order
-- placed through it has nowhere to deliver to. PostgREST chooses an overload by
-- which JSON keys arrive, which means a stale or hand-rolled client could still
-- reach it. Make it unreachable from the browser.
--
-- Note all three roles: PUBLIC is a separate ACL entry from anon, and Supabase
-- grants execute to anon and authenticated by default on every new function, so
-- revoking from PUBLIC alone would leave both of them in place.
revoke all on function place_custom_order(
  text, text, text, text, text, text[], text, text[], integer, text
) from public, anon, authenticated;


-- ═══ TRACK ORDER ═══════════════════════════════════════════════════════════
-- (Also missing from the previous schema, while the app called it by name.)
-- Deliberately narrow: an order number reveals status and a first name.
drop function if exists track_order(text);

create or replace function track_order(p_order_number text)
returns table (
  order_number    text,
  status          text,
  first_name      text,
  total           integer,
  estimated_price integer,
  is_custom       boolean,
  created_at      timestamptz,
  needs_details   boolean,   -- no delivery address on file yet
  needs_payment   boolean,   -- no payment receipt on file yet
  delivery_free   boolean,   -- true = free (Lagos); false = quoted separately
  -- Delivered, and no photo sent yet. This is what puts the "show us how it
  -- arrived" panel on the track page. Note what it does NOT reveal: whether a
  -- photo exists is said only as a yes/no, and the photo itself is never
  -- reachable from here.
  wants_photo     boolean
)
language sql
stable
security definer
set search_path = public
as $fn$
  select * from (
    select o.order_number, o.status, split_part(o.customer_name, ' ', 1) as first_name,
           o.total, null::integer as estimated_price, false as is_custom, o.created_at,
           false as needs_details, false as needs_payment, o.delivery_free,
           o.status = 'delivered' and o.delivery_photo_path is null as wants_photo
      from orders o
     where upper(trim(o.order_number)) = upper(trim(p_order_number))
    union all
    select c.order_number, c.status, split_part(c.customer_name, ' ', 1),
           null::integer, c.estimated_price, true, c.created_at,
           c.address is null, c.payment_receipt_path is null, c.delivery_free,
           c.status = 'delivered' and c.delivery_photo_path is null
      from custom_orders c
     where upper(trim(c.order_number)) = upper(trim(p_order_number))
  ) hits
  limit 1;
$fn$;

revoke all on function track_order(text) from public;
grant execute on function track_order(text) to anon, authenticated;

drop trigger if exists orders_status_notify        on orders;
drop trigger if exists custom_orders_status_notify on custom_orders;

create trigger orders_status_notify
  after update on orders
  for each row
  when (
    old.status is distinct from new.status
    and new.status in ('confirmed', 'shipped', 'delivered', 'cancelled')
  )
  execute function notify_email();

create trigger custom_orders_status_notify
  after update on custom_orders
  for each row
  when (
    old.status is distinct from new.status
    and new.status in ('confirmed', 'shipped', 'delivered', 'cancelled')
  )
  execute function notify_email();

-- A customer adding their address or receipt from the track page. Only the
-- null -> value transition fires it, so an admin editing a row never mails anyone.
drop trigger if exists custom_orders_complete_notify on custom_orders;

create trigger custom_orders_complete_notify
  after update on custom_orders
  for each row
  when (
    (old.address is null and new.address is not null)
    or (old.payment_receipt_path is null and new.payment_receipt_path is not null)
  )
  execute function notify_email();

-- ═══ DELIVERY PHOTOS ═══════════════════════════════════════════════════════
-- PRIVATE, exactly like payment receipts. A customer sends one in; only an
-- admin can read one back, through a short-lived signed URL.
--
-- Why private: these are photographs taken inside someone's home, often with
-- a face or a doorway in frame. A public bucket would make every one of them
-- a URL anybody could find.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('delivery-photos', 'delivery-photos', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do update
  set public = false,
      file_size_limit = 10485760,
      allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif'];

drop policy if exists "delivery_photos_public_insert" on storage.objects;
drop policy if exists "delivery_photos_admin_read"    on storage.objects;
drop policy if exists "delivery_photos_admin_delete"  on storage.objects;

create policy "delivery_photos_public_insert" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'delivery-photos');

create policy "delivery_photos_admin_read" on storage.objects
  for select to authenticated using (bucket_id = 'delivery-photos' and is_admin());

-- A customer who sends the wrong photo by mistake has no way to take it back,
-- so an admin needs to be able to remove one on request.
create policy "delivery_photos_admin_delete" on storage.objects
  for delete to authenticated using (bucket_id = 'delivery-photos' and is_admin());


-- ═══ DELIVERED_AT, KEPT HONEST ═════════════════════════════════════════════
-- Stamped by the database the first time an order reaches 'delivered', and
-- cleared if it ever moves back out. Doing this in a trigger rather than in
-- the admin panel means the date can never disagree with the status — and a
-- status changed directly in the SQL editor still gets stamped.

create or replace function touch_delivered_at()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  if new.status = 'delivered' and coalesce(old.status, '') <> 'delivered' then
    new.delivered_at := now();
  elsif new.status <> 'delivered' then
    new.delivered_at := null;
  end if;
  return new;
end;
$fn$;

drop trigger if exists orders_delivered_at        on orders;
drop trigger if exists custom_orders_delivered_at on custom_orders;

create trigger orders_delivered_at
  before update of status on orders
  for each row execute function touch_delivered_at();

create trigger custom_orders_delivered_at
  before update of status on custom_orders
  for each row execute function touch_delivered_at();


-- ═══ CONFIRM A DELIVERY ════════════════════════════════════════════════════
-- The customer's side of the delivered email: "here is how it arrived".
--
-- Same security shape as complete_custom_order(). An order number is a weak
-- secret, so writing to an order needs the email it was placed with as well,
-- and even then this can only ever FILL A GAP — a photo already on file is
-- never overwritten. So a guessed number plus a guessed email still cannot
-- replace somebody's proof of delivery with something else.
--
-- The photo is optional. A note on its own ("it arrived fine, thank you") is
-- a perfectly good confirmation and is accepted as one.

create or replace function confirm_delivery(
  p_order_number text,
  p_email        text,
  p_photo_path   text default null,
  p_note         text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $fn$
declare
  v_id        uuid;
  v_custom    boolean;
  v_status    text;
  v_has_photo boolean;
  v_note      text := nullif(trim(coalesce(p_note, '')), '');
  v_photo     text := nullif(trim(coalesce(p_photo_path, '')), '');
begin
  if v_photo is null and v_note is null then
    raise exception 'Please add a photo or a short note.' using errcode = '22000';
  end if;
  if length(coalesce(v_note, '')) > 1000 then
    raise exception 'Please keep the note under 1000 characters.' using errcode = '22000';
  end if;

  -- Look in both tables. An order number is unique across the two, so at most
  -- one of these can match.
  select o.id, false, o.status, o.delivery_photo_path is not null
    into v_id, v_custom, v_status, v_has_photo
    from orders o
   where upper(trim(o.order_number)) = upper(trim(coalesce(p_order_number, '')))
     and lower(trim(o.email)) = lower(trim(coalesce(p_email, '')))
   for update;

  if not found then
    select c.id, true, c.status, c.delivery_photo_path is not null
      into v_id, v_custom, v_status, v_has_photo
      from custom_orders c
     where upper(trim(c.order_number)) = upper(trim(coalesce(p_order_number, '')))
       and lower(trim(c.email)) = lower(trim(coalesce(p_email, '')))
     for update;
  end if;

  -- One message for "no such order" and "wrong email" alike: telling them
  -- apart would let anyone probe which order numbers exist.
  if v_id is null then
    raise exception 'We could not match that order number and email.' using errcode = '22000';
  end if;

  if v_status <> 'delivered' then
    raise exception 'This order is not marked delivered yet, so there is nothing to confirm.'
      using errcode = '22000';
  end if;

  if v_has_photo then
    raise exception 'We already have your confirmation for this order. Thank you!'
      using errcode = '22000';
  end if;

  if v_custom then
    update custom_orders
       set delivery_photo_path   = v_photo,
           delivery_note         = v_note,
           delivery_confirmed_at = now()
     where id = v_id;
  else
    update orders
       set delivery_photo_path   = v_photo,
           delivery_note         = v_note,
           delivery_confirmed_at = now()
     where id = v_id;
  end if;
end;
$fn$;

revoke all on function confirm_delivery(text,text,text,text) from public;
grant execute on function confirm_delivery(text,text,text,text) to anon, authenticated;


-- ═══ DELIVERY CONFIRMATION ALERT ═══════════════════════════════════════════
-- Tell the shop when proof of delivery arrives. Without this the photo sits
-- in a private bucket that nobody has a reason to go and look in.
--
-- Fires only on the null -> value transition, so an admin tidying a row
-- never re-sends it.

drop trigger if exists orders_delivery_confirm_notify        on orders;
drop trigger if exists custom_orders_delivery_confirm_notify on custom_orders;

create trigger orders_delivery_confirm_notify
  after update on orders
  for each row
  when (old.delivery_confirmed_at is null and new.delivery_confirmed_at is not null)
  execute function notify_email();

create trigger custom_orders_delivery_confirm_notify
  after update on custom_orders
  for each row
  when (old.delivery_confirmed_at is null and new.delivery_confirmed_at is not null)
  execute function notify_email();


-- ═══ SALES ═════════════════════════════════════════════════════════════════
-- One row per season. The row carries the copy and the schedule; the colours
-- live in src/index.css as token overrides on html[data-season="…"], because
-- a colour belongs in the stylesheet and not in a database.
--
-- WHAT A SALE IS NOT
-- ──────────────────
-- It is not a discount rule. There is no percentage and no "everything must
-- go" switch anywhere in this system. Prices are reduced one product at a
-- time, by hand, in products.sale_price. A sale row only changes how the shop
-- LOOKS and what it SAYS — which is why switching Halloween on cannot
-- accidentally reprice the catalogue.

create table if not exists sales (
  id         uuid primary key default gen_random_uuid(),
  season     text unique not null,
  headline   text,
  subhead    text,
  active     boolean not null default false,
  starts_at  timestamptz,
  ends_at    timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table sales drop constraint if exists sales_season_check;
alter table sales add constraint sales_season_check
  check (season in (
    'valentines','easter','mothersday','independence',
    'halloween','blackfriday','christmas','newyear'
  ));

-- Dates are optional, but a backwards window is always a mistake.
alter table sales drop constraint if exists sales_window_check;
alter table sales add constraint sales_window_check
  check (starts_at is null or ends_at is null or ends_at > starts_at);

-- At most one sale may be switched on. Two seasons at once would mean two
-- sets of token overrides competing, and whichever lost would still be
-- telling customers about a sale. A partial unique index on a constant is the
-- cheapest way to say "only one row may have active = true".
drop index if exists sales_one_active_idx;
create unique index sales_one_active_idx on sales ((true)) where active;

alter table sales enable row level security;

drop policy if exists "sales_admin_all"    on sales;
drop policy if exists "sales_public_read"  on sales;

-- Admins only. There is deliberately NO public select policy: an unannounced
-- Black Friday headline, scheduled three weeks out, would otherwise be
-- readable by anyone with the anon key. The storefront sees the live sale
-- through active_sale() below and nothing else.
create policy "sales_admin_all" on sales
  for all to authenticated using (is_admin()) with check (is_admin());

drop trigger if exists sales_touch on sales;
create trigger sales_touch before update on sales
  for each row execute function touch_updated_at();

-- Seed a row per season so the admin panel has something to edit. Headlines
-- are left null on purpose — a real one should be written, not defaulted.
insert into sales (season)
select s from unnest(array[
  'valentines','easter','mothersday','independence',
  'halloween','blackfriday','christmas','newyear'
]) as s
on conflict (season) do nothing;


-- ═══ THE LIVE SALE ═════════════════════════════════════════════════════════
-- What the storefront is allowed to know. Returns at most one row, and only
-- when the sale is BOTH switched on and inside its window.
--
-- Evaluating the window here rather than in the browser matters: a tab left
-- open overnight would otherwise keep showing yesterday's sale, and a clock
-- set wrong on a phone would show one that never started.

create or replace function active_sale()
returns table (season text, headline text, subhead text, ends_at timestamptz)
language sql
stable
security definer
set search_path = public
as $fn$
  select s.season, s.headline, s.subhead, s.ends_at
    from sales s
   where s.active
     and (s.starts_at is null or now() >= s.starts_at)
     and (s.ends_at   is null or now() <= s.ends_at)
   limit 1;
$fn$;

revoke all on function active_sale() from public;
grant execute on function active_sale() to anon, authenticated;


-- ═══ SWITCH THE SALE ═══════════════════════════════════════════════════════
-- Turning one season on turns every other off, in a single statement.
--
-- WHY THIS IS NOT TWO UPDATES FROM THE BROWSER
-- ────────────────────────────────────────────
-- sales_one_active_idx permits exactly one active row. Doing this as
-- "deactivate the old, activate the new" from the admin panel means a moment
-- where both are set — and if the second call fails or the tab is closed
-- between them, the shop is left with either two sales or none. One statement
-- in one transaction cannot land half-done.
--
-- Passing null switches everything off and returns the shop to house style.

create or replace function set_active_sale(p_season text default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $fn$
begin
  if not is_admin() then
    raise exception 'Not authorised.' using errcode = '42501';
  end if;

  if p_season is not null and not exists (select 1 from sales where season = p_season) then
    raise exception 'Unknown season: %', p_season using errcode = '22000';
  end if;

  -- Switched off first, then on. Two statements, but one transaction — which
  -- is what matters. A single combined UPDATE would be neater to read and can
  -- trip sales_one_active_idx part-way through, because a partial unique index
  -- is checked row by row and cannot be deferred to the end of the statement.
  update sales set active = false where active and season is distinct from p_season;

  if p_season is not null then
    update sales set active = true where season = p_season and not active;
  end if;
end;
$fn$;

revoke all on function set_active_sale(text) from public, anon;
grant execute on function set_active_sale(text) to authenticated;


-- ═══ WHATSAPP NOTIFICATIONS ════════════════════════════════════════════════
-- The same shape as the email triggers: hand the row to an Edge Function and
-- let it do the talking. See supabase/functions/whatsapp/index.ts.
--
-- WHY A SECOND FUNCTION RATHER THAN MORE WORK INSIDE `notify`
-- ──────────────────────────────────────────────────────────
-- Email and WhatsApp fail for completely unrelated reasons — an expired
-- Resend key, a WhatsApp template rejected by Meta, a number that has never
-- messaged the business. Keeping them apart means a WhatsApp problem can
-- never stop a receipt going out, and the logs say plainly which channel
-- broke.
--
-- Like notify_email(), this stays silent until its two Vault secrets exist,
-- so an order placed before WhatsApp is configured still succeeds.

create or replace function notify_whatsapp()
returns trigger
language plpgsql
security definer
set search_path = public, net, vault
as $fn$
declare
  v_url    text;
  v_secret text;
begin
  select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'whatsapp_function_url';
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'whatsapp_hook_secret';

  if v_url is null or v_secret is null then
    return null;
  end if;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'x-hook-secret', v_secret
               ),
    body    := jsonb_build_object(
                 'type',       tg_op,
                 'table',      tg_table_name,
                 'record',     to_jsonb(new),
                 'old_record', case when tg_op = 'UPDATE' then to_jsonb(old) end
               ),
    timeout_milliseconds := 5000
  );

  return null;

-- A paid order must never be lost because a message could not be queued.
exception when others then
  raise warning 'notify_whatsapp(%) failed: %', tg_table_name, sqlerrm;
  return null;
end;
$fn$;

revoke all on function notify_whatsapp() from public, anon, authenticated;

drop trigger if exists orders_whatsapp               on orders;
drop trigger if exists custom_orders_whatsapp        on custom_orders;
drop trigger if exists orders_whatsapp_status        on orders;
drop trigger if exists custom_orders_whatsapp_status on custom_orders;

-- "Order made" — the message that goes out the moment an order lands.
create trigger orders_whatsapp
  after insert on orders
  for each row execute function notify_whatsapp();

create trigger custom_orders_whatsapp
  after insert on custom_orders
  for each row execute function notify_whatsapp();

-- Every status change, including 'processing'. WhatsApp is a different
-- medium from email: a one-line "it's on the bench now" is welcome in a chat
-- thread and would be junk in an inbox, which is why the filter here is
-- wider than the one on orders_status_notify.
create trigger orders_whatsapp_status
  after update on orders
  for each row
  when (old.status is distinct from new.status)
  execute function notify_whatsapp();

create trigger custom_orders_whatsapp_status
  after update on custom_orders
  for each row
  when (old.status is distinct from new.status)
  execute function notify_whatsapp();


-- ═══ WHATSAPP MESSAGE LOG ══════════════════════════════════════════════════
-- What was sent, to which number, and what Meta said about it. The same
-- reasoning as email_events: a message that silently failed should leave a
-- trace in the database rather than only in a dashboard someone has to
-- remember to open.
--
-- Written by the `whatsapp` Edge Function with the service role, so there is
-- no insert policy — nothing reachable from a browser may write this.

create table if not exists whatsapp_events (
  id           uuid primary key default gen_random_uuid(),
  wa_message_id text,                 -- Meta's message id
  order_number text,
  recipient    text,                  -- E.164, as sent
  kind         text not null,         -- order_placed, status_confirmed, ...
  ok           boolean not null,
  error        text,
  payload      jsonb,
  created_at   timestamptz not null default now()
);

create index if not exists whatsapp_events_order_idx   on whatsapp_events (order_number);
create index if not exists whatsapp_events_created_idx on whatsapp_events (created_at desc);

alter table whatsapp_events enable row level security;

drop policy if exists "whatsapp_events_admin_read" on whatsapp_events;

-- Who was messaged what is customer data. Admins only, and read-only even for
-- them: this is a log, not something to edit.
create policy "whatsapp_events_admin_read" on whatsapp_events
  for select to authenticated using (is_admin());


-- ═══ DELIVERY QUEUE (ADMIN) ════════════════════════════════════════════════
-- Powers the Deliveries tab: everything out for delivery or delivered, from
-- both order tables, in one list, with whether proof has come back.
--
-- A view rather than two queries in the browser, so "shipped and delivered,
-- newest first" is defined once and the tab cannot show the two tables
-- sorted differently. is_admin() is checked inside, because a view does not
-- inherit the RLS of the person reading it.

create or replace function delivery_queue()
returns table (
  id                    uuid,
  order_number          text,
  is_custom             boolean,
  customer_name         text,
  email                 text,
  phone                 text,
  address               text,
  state                 text,
  delivery_free         boolean,
  is_gift               boolean,
  recipient_name        text,
  status                text,
  value                 integer,
  shipped_or_delivered  timestamptz,
  delivered_at          timestamptz,
  delivery_photo_path   text,
  delivery_note         text,
  delivery_confirmed_at timestamptz,
  created_at            timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $fn$
begin
  if not is_admin() then
    raise exception 'Not authorised.' using errcode = '42501';
  end if;

  return query
    select * from (
      select o.id, o.order_number, false as is_custom, o.customer_name, o.email, o.phone,
             o.address, o.state, o.delivery_free, o.is_gift, o.recipient_name,
             o.status, o.total as value,
             coalesce(o.delivered_at, o.updated_at) as moved_at, o.delivered_at,
             o.delivery_photo_path, o.delivery_note, o.delivery_confirmed_at,
             o.created_at
        from orders o
       where o.status in ('shipped', 'delivered')
      union all
      select c.id, c.order_number, true, c.customer_name, c.email, c.phone,
             c.address, c.state, c.delivery_free, c.is_gift, c.recipient_name,
             c.status, c.estimated_price,
             coalesce(c.delivered_at, c.updated_at), c.delivered_at,
             c.delivery_photo_path, c.delivery_note, c.delivery_confirmed_at,
             c.created_at
        from custom_orders c
       where c.status in ('shipped', 'delivered')
    ) rows
    -- Most recently moved first: the ones still to chase sit at the top.
    order by rows.moved_at desc;
end;
$fn$;

revoke all on function delivery_queue() from public, anon;
grant execute on function delivery_queue() to authenticated;


