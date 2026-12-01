'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { redirectIfSessionInvalid } from '@/lib/auth';
import type { Product, StockByLoc, LocationInfo, Company, StockByCompany } from '@/lib/types';
import { DEFAULT_COMPANY_ID } from '@/lib/types';
import { isOrderOnly } from '@/lib/orderOnly';
import { readPageCache, writePageCache } from '@/lib/pageCache';
import { applyOrder, sanitizeItems, type ListItem, type ProductOrder } from '@/lib/productOrder';

interface ProductsData {
  products:    Product[];               // in display order: the list in use (Stock → Arrange), else A–Z
  order:       ProductOrder | null;     // which section each product is in, for group headings; null = no list in use
  listName:    string | null;           // name of the list in use
  locations:   LocationInfo[];          // all active locations from DB
  companies:   Company[];               // the one company: Jay Aadinath Enterprises Ltd
  stockByLoc:  StockByLoc;              // location_id → product_id → pieces (ALL companies combined)
  boxByLoc:    StockByLoc;              // location_id → product_id → boxes  (ALL companies combined)
  stockByCompany: StockByCompany;       // company_id → location_id → product_id → pieces
  boxByCompany:   StockByCompany;       // company_id → location_id → product_id → boxes
  loading:     boolean;
  // True while the data shown is last visit's saved copy and fresh data is
  // still loading. Stock changes must wait until it's false — they're
  // worked out from the numbers on screen.
  stale:       boolean;
  error:       string | null;
  refresh:     () => void;
}

type StockRow = { product_id: number; quantity: number | null; box_quantity: number | null; location_id: number; company_id: number | null };

// The raw query results; this is what's cached between visits.
interface RawProducts {
  prods: Product[];
  stock: StockRow[];
  locs:  LocationInfo[];
  comps: Company[];
  // The product list in use (Stock → Arrange). Missing in copies cached
  // before this existed, and null when no list is in use — both mean A–Z.
  list?: { name: string; items: ListItem[] } | null;
}

const CACHE_KEY = 'products';

// includeOrderOnly: also return products that exist only on the Place an
// Order page (see lib/orderOnly.ts). Every other page leaves them out.
export function useProducts({ includeOrderOnly = false }: { includeOrderOnly?: boolean } = {}): ProductsData {
  const [products,   setProducts]   = useState<Product[]>([]);
  const [order,      setOrder]      = useState<ProductOrder | null>(null);
  const [listName,   setListName]   = useState<string | null>(null);
  const [locations,  setLocations]  = useState<LocationInfo[]>([]);
  const [companies,  setCompanies]  = useState<Company[]>([]);
  const [stockByLoc, setStockByLoc] = useState<StockByLoc>({});
  const [boxByLoc,   setBoxByLoc]   = useState<StockByLoc>({});
  const [stockByCompany, setStockByCompany] = useState<StockByCompany>({});
  const [boxByCompany,   setBoxByCompany]   = useState<StockByCompany>({});
  const [loading,    setLoading]    = useState(true);
  const [stale,      setStale]      = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [tick,       setTick]       = useState(0);
  // Only the FIRST load shows the full-page spinner — or, with a saved copy
  // from last visit, no spinner at all. Later refreshes (after a sale /
  // adjust / transfer) update data silently so the page keeps its filters,
  // search, and scroll position.
  const firstLoad = useRef(true);

  useEffect(() => {
    let cancelled = false;
    setError(null);

    function apply({ prods, stock, locs, comps, list }: RawProducts) {
      // Combined maps (all companies summed) + per-company maps.
      const sbl: StockByLoc = {};
      const bbl: StockByLoc = {};
      const sbc: StockByCompany = {};
      const bbc: StockByCompany = {};
      for (const row of stock) {
        const lid = row.location_id;
        const cid = row.company_id ?? DEFAULT_COMPANY_ID;
        const q = row.quantity ?? 0;
        const b = row.box_quantity ?? 0;
        // combined — SUM across companies (never overwrite)
        if (!sbl[lid]) { sbl[lid] = {}; bbl[lid] = {}; }
        sbl[lid][row.product_id] = (sbl[lid][row.product_id] ?? 0) + q;
        bbl[lid][row.product_id] = (bbl[lid][row.product_id] ?? 0) + b;
        // per-company
        if (!sbc[cid]) { sbc[cid] = {}; bbc[cid] = {}; }
        if (!sbc[cid][lid]) { sbc[cid][lid] = {}; bbc[cid][lid] = {}; }
        sbc[cid][lid][row.product_id] = q;
        bbc[cid][lid][row.product_id] = b;
      }

      // Locations fallback (RLS/empty) — keep names + the 3rd location visible.
      let locationList = locs;
      if (locationList.length === 0) {
        const KNOWN: Record<number, string> = { 1: 'Main Store', 2: 'Back Godown', 3: 'Main Store First Floor' };
        locationList = [1, 2, 3].map(id => ({ location_id: id, location_name: KNOWN[id] ?? `Location ${id}`, active_status: true }));
        for (const row of stock) {
          if (!locationList.some(l => l.location_id === row.location_id)) {
            locationList.push({ location_id: row.location_id, location_name: `Location ${row.location_id}`, active_status: true });
          }
        }
      }

      // Companies fallback so the UI still works before the table is populated.
      const companyList = comps.length > 0 ? comps
        : [{ company_id: 2, company_name: 'Jay Aadinath Enterprises Ltd', active_status: true }];

      const totalStock = (p: Product) => Object.keys(sbl).reduce((s, lid) =>
        s + (sbl[+lid][p.product_id] ?? 0) + (bbl[+lid][p.product_id] ?? 0) * (p.pieces_per_box || 1), 0);
      const shown = includeOrderOnly ? prods : prods.filter(p => !isOrderOnly(p, totalStock(p)));
      const ordered = applyOrder(shown, list?.items);
      setProducts(ordered.products);
      setOrder(ordered.order);
      setListName(list ? list.name : null);
      setLocations(locationList);
      setCompanies(companyList);
      setStockByLoc(sbl);
      setBoxByLoc(bbl);
      setStockByCompany(sbc);
      setBoxByCompany(bbc);
    }

    // First load: show last visit's data straight away when there is one.
    if (firstLoad.current) {
      const cached = readPageCache<RawProducts>(CACHE_KEY);
      if (cached) { apply(cached); setStale(true); setLoading(false); }
      else setLoading(true);
    }

    async function load() {
      const [{ data: prods, error: pErr }, { data: stock, error: sErr }, { data: locs }, { data: comps }, { data: lists }] =
        await Promise.all([
          supabase.from('products').select('*').eq('active_status', true).order('product_name'),
          supabase.from('stock_by_location').select('product_id, quantity, box_quantity, location_id, company_id'),
          supabase.from('locations').select('location_id, location_name, active_status').eq('active_status', true).order('location_id'),
          supabase.from('companies').select('company_id, company_name, active_status').order('company_id'),
          // The list in use. Its error is deliberately ignored: a missing table
          // (migration not run yet) or a blocked read just means plain A–Z.
          supabase.from('product_lists').select('name, items').eq('is_active', true).order('id').limit(1),
        ]);

      if (cancelled) return;
      if (pErr || sErr) {
        // A rejected/expired login token makes these reads fail even though
        // the data is fine (the public key can still read it). Send the user
        // back to login instead of showing a blank inventory.
        if (redirectIfSessionInvalid(pErr ?? sErr)) return;
        setError((pErr ?? sErr)!.message);
        setLoading(false);
        return;
      }

      const raw: RawProducts = {
        prods: (prods ?? []) as Product[],
        stock: (stock ?? []) as StockRow[],
        locs:  (locs ?? []) as LocationInfo[],
        comps: (comps ?? []) as Company[],
        list:  lists?.[0] ? { name: String(lists[0].name), items: sanitizeItems(lists[0].items) } : null,
      };
      apply(raw);
      writePageCache(CACHE_KEY, raw);
      firstLoad.current = false;
      setStale(false);
      setLoading(false);
    }

    load();
    return () => { cancelled = true; };
  }, [tick, includeOrderOnly]);

  const refresh = useCallback(() => setTick(t => t + 1), []);

  return { products, order, listName, locations, companies, stockByLoc, boxByLoc, stockByCompany, boxByCompany, loading, stale, error, refresh };
}
