# Go-live runbook — new admin

The new admin is committed on branch **`admin-redesign`** (28 commits ahead of
`master`) and builds cleanly (`npm run build` → `out/`). I could not deploy it
for you: the Git account signed in here has no push access (403), and I don't
have your Cloudflare or production-DB credentials. These steps are all you need.

> **Recommended: deploy as a PREVIEW first** (push the branch, don't merge to
> master). Cloudflare builds a separate preview URL you can test online while the
> current live site keeps working. Promote to production only once you're happy.

---

## Step 1 — Apply the one DB migration (Supabase → SQL Editor → run)
> **Product order lists (Stock → Arrange):** also run `supabase/34_product_lists.sql`
> (additive, safe on live). Until it is run the app keeps showing products A–Z and
> the Arrange tab says it is not set up.

Everything else (choice-groups, purchase extras) needs **no** DB change — those
columns already exist in production. Only the **depletable boxes** feature needs
this. It is additive and safe on live data (477 boxes stay valid).

```sql
alter table public.product_boxes drop constraint if exists product_boxes_pcs_check;
alter table public.product_boxes add constraint product_boxes_pcs_check check (pcs >= 0);
alter table public.product_boxes drop constraint if exists product_boxes_status_check;
alter table public.product_boxes add constraint product_boxes_status_check check (status in ('sealed','open','sold','void'));

create or replace function public.deplete_box(p_box_id bigint, p_qty integer)
returns integer language plpgsql security definer set search_path = public as $$
declare rem integer;
begin
  if coalesce(public.app_role(),'') not in ('admin','staff') then raise exception 'Not allowed' using errcode='42501'; end if;
  if p_qty <= 0 then raise exception 'Quantity must be positive'; end if;
  update product_boxes set pcs = greatest(pcs - p_qty, 0),
      status = case when pcs - p_qty <= 0 then 'sold' else 'open' end,
      sold_at = case when pcs - p_qty <= 0 then now() else sold_at end
   where box_id = p_box_id and status in ('sealed','open') returning pcs into rem;
  if rem is null then raise exception 'Box % is not available', p_box_id; end if;
  return rem;
end $$;
grant execute on function public.deplete_box(bigint, integer) to authenticated;

create or replace function public.reconcile_boxes(p_product_id integer, p_location_id integer)
returns void language plpgsql security definer set search_path = public as $$
declare q integer; deficit integer; b record;
begin
  if coalesce(public.app_role(),'') not in ('admin','staff') then raise exception 'Not allowed' using errcode='42501'; end if;
  select quantity into q from stock_by_location where product_id = p_product_id and location_id = p_location_id;
  if q is null then q := 0; end if;
  select coalesce(sum(pcs),0) - q into deficit from product_boxes where product_id = p_product_id and location_id = p_location_id and status in ('sealed','open');
  if deficit <= 0 then return; end if;
  for b in select box_id, pcs from product_boxes where product_id = p_product_id and location_id = p_location_id and status in ('sealed','open') order by created_at asc, box_id asc loop
    exit when deficit <= 0;
    if b.pcs <= deficit then update product_boxes set pcs = 0, status = 'sold', sold_at = now() where box_id = b.box_id; deficit := deficit - b.pcs;
    else update product_boxes set pcs = pcs - deficit, status = 'open' where box_id = b.box_id; deficit := 0; end if;
  end loop;
end $$;
grant execute on function public.reconcile_boxes(integer, integer) to authenticated;

create or replace function public.void_box(p_box_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(public.app_role(),'') <> 'admin' then raise exception 'Admins only' using errcode='42501'; end if;
  update product_boxes set status = 'void' where box_id = p_box_id and status in ('sealed','open');
end $$;
grant execute on function public.void_box(bigint) to authenticated;
```

## Step 2 — Push the code (you, with repo write access)
On this machine, sign Git in as an account that can push to
`infoaadinathenterprise-stack/Aadinath-Inventory`, then:

```powershell
cd C:\Users\anjan\Desktop\Coding\MindBridge\aadinath-showcase
git push -u origin admin-redesign
```

Cloudflare Pages builds a **preview deployment** automatically. Find its URL in
Cloudflare → Pages → your project → Deployments (the `admin-redesign` one).

## Step 3 — Preview env vars (only if the preview can't reach Supabase)
If the preview loads but shows no data, the Preview environment is missing the
build vars. In Cloudflare → Pages → project → Settings → Environment variables,
copy these from Production to **Preview**: `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` (and any others Production has), then re-deploy.

## Step 4 — Test on the preview URL (it uses your LIVE data + auth)
Log in (your real admin), and exercise the new features. Note: the preview talks
to production Supabase, so real sales/stock changes are real.

## Step 5 — Promote to production (only when happy)
```powershell
git checkout master && git merge admin-redesign && git push origin master
```
Cloudflare rebuilds and the live site becomes the new admin.

---

## ⚠️ Honest status before you rely on it
- **Built & verified (local, incl. real catalogue):** Dashboard, POS (loose/box
  selling, cross-location, **depletable barcoded boxes**, **choice-group picker**,
  camera/manual scan, VAT line), Today's Sales (void+restock), Approvals, Stock
  (catalogue, **Boxes** tab, images, labels, history, audit), Buy (purchases +
  **transporter/delivery/discount/VAT**, reorder, suppliers/transporters), People.
- **NOT built yet (will not work until added):**
  - **Sell-by-length / meter** (pipes & cables — ~9 products).
  - **WiFi label-relay printing** (needs the relay; the Labels sheet still prints).
  - **Purchase bill-image upload** (delivery/transporter/discount/VAT are in).
- **Not yet tested against your real data at scale online** — that's the point of
  the preview. Keep the old site as the fallback until the preview checks out.
