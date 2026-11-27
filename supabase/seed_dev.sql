-- ============================================================================
--  seed_dev.sql — realistic sample data for the LOCAL dev database only.
--  Applied after 00..28. Never for production. PINs are plaintext (dev login).
-- ============================================================================

-- Locations: insert in id order so 1=Main Store, 2=Back Godown, 3=First Floor
-- (matches STORE_TABS in lib/types.ts).
insert into public.locations (location_id, location_name, active_status) overriding system value values
  (1, 'Main Store', true),
  (2, 'Back Godown', true),
  (3, 'Main Store First Floor', true);
select setval(pg_get_serial_sequence('public.locations','location_id'), 3, true);

-- Users (plaintext PIN for local login). One admin, one staff.
insert into public.app_users (user_id, full_name, email, role, active_status, pin) overriding system value values
  (1, 'Raju Patel',   'raju@aadinath.local',  'admin', true, '1234'),
  (2, 'Mary Wanjiku', 'mary@aadinath.local',  'staff', true, '1111'),
  (3, 'John Kamau',   'john@aadinath.local',  'staff', true, '2222');
select setval(pg_get_serial_sequence('public.app_users','user_id'), 3, true);

-- Suppliers
insert into public.suppliers (supplier_id, supplier_name, phone, address, notes, active_status) overriding system value values
  (1, 'Nairobi Power Tools Ltd', '+254722111222', 'Kirinyaga Rd, Nairobi', 'Main tools supplier', true),
  (2, 'Mombasa Diesel Spares',   '+254733444555', 'Jomo Kenyatta Ave, Mombasa', NULL, true),
  (3, 'Western Bearings & Belts', '+254711777888', 'Kakamega', 'Bearings, belts', true);
select setval(pg_get_serial_sequence('public.suppliers','supplier_id'), 3, true);

-- Transporters
insert into public.transporters (transporter_id, transporter_name, phone, address, notes, active_status) overriding system value values
  (1, 'Easy Coach Parcels', '+254700123123', 'Nairobi', NULL, true),
  (2, 'Guardian Couriers',  '+254700456456', 'Kisumu',  NULL, true);
select setval(pg_get_serial_sequence('public.transporters','transporter_id'), 2, true);

-- Products (varied categories; bearings & v-belts sold by the box)
insert into public.products
  (product_id, product_name, type, brand, model, stock_keeping_unit, unit_of_measure, display_unit, pieces_per_box, box_selling_price, reorder_level, selling_price, buying_price)
  overriding system value values
  (1,'Lister 8HP Diesel Engine','Engines','Lister','LT1-8','ENG-LST-8','piece',NULL,NULL,NULL,5,48000,39000),
  (2,'Kipor 5.5kVA Generator','Generators','Kipor','KDE6700','GEN-KPR-55','piece',NULL,NULL,NULL,3,64000,52000),
  (3,'Premier Posho Mill Unit','Posho Mills','Premier','1A','PM-PRM-1A','piece',NULL,NULL,NULL,3,92000,76000),
  (4,'Pedrollo Submersible Pump 1.5HP','Pumps','Pedrollo','4SR','PMP-PED-15','piece',NULL,NULL,NULL,6,18500,14200),
  (5,'Monsoon Water Pump 1HP','Pumps','Monsoon','MW-1','PMP-MON-1','piece',NULL,NULL,NULL,8,9800,7300),
  (6,'SKF 6204 ZZ Bearing','Bearings','SKF','6204ZZ','BRG-SKF-6204','piece','box',10,3200,40,320,180),
  (7,'SKF 6205 ZZ Bearing','Bearings','SKF','6205ZZ','BRG-SKF-6205','piece','box',10,3600,40,360,205),
  (8,'Chloride Exide N70 Battery','Batteries','Chloride','N70','BAT-CHL-N70','piece',NULL,NULL,NULL,10,11800,9400),
  (9,'Bosch Angle Grinder 850W','Power Tools','Bosch','GWS850','PT-BSH-AG','piece',NULL,NULL,NULL,10,6400,4800),
  (10,'Makita Drill 13mm','Power Tools','Makita','HP1630','PT-MKT-DR','piece',NULL,NULL,NULL,8,7200,5500),
  (11,'Solar Panel 200W Mono','Solar','Felicity','FL-M200','SOL-FEL-200','piece',NULL,NULL,NULL,6,14500,11000),
  (12,'V-Belt A-section A42','Spares','Fenner','A42','SPR-FEN-A42','piece','box',25,6000,50,240,130),
  (13,'Posho Mill Grinding Stone 24in','Spares','Premier','GS24','SPR-PRM-GS24','piece',NULL,NULL,NULL,4,8200,6100),
  (14,'Engine Oil 20W-50 5L','Consumables','Rymax','20W50','CON-RYM-5L','piece',NULL,NULL,NULL,15,2600,1850),
  (15,'Posho Mill Complete Set','Posho Mills','Premier','SET-1A','PM-SET-1A','set',NULL,NULL,NULL,2,108000,88000);
select setval(pg_get_serial_sequence('public.products','product_id'), 15, true);

-- Component bundle: product 15 (complete set) = mill + grinding stone + 2 v-belts
insert into public.product_components (product_id, component_product_id, quantity, choice_group) values
  (15, 3, 1, NULL),
  (15, 13, 1, NULL),
  (15, 12, 2, NULL);

-- Stock by location (company 2 by default). Some low/zero for alerts.
insert into public.stock_by_location (product_id, location_id, quantity, box_quantity) values
  (1,1,2,0),  (1,2,1,0),                     -- Lister engine: LOW (reorder 5)
  (2,1,4,0),                                  -- generator
  (3,2,1,0),  (3,1,0,0),                      -- posho mill: LOW in godown
  (4,1,14,0), (4,3,5,0),
  (5,1,11,0),
  (6,3,22,3), (6,1,8,1),                      -- bearings: pieces + boxes
  (7,3,18,2),
  (8,1,6,0),                                  -- battery: LOW (reorder 10)
  (9,1,9,0),  (9,3,4,0),
  (10,1,12,0),
  (11,1,7,0),
  (12,3,40,5),
  (13,2,6,0),
  (14,1,28,0),
  (15,2,1,0);
update public.products p set current_stock = s.tot
  from (select product_id, sum(quantity + box_quantity*coalesce((select pieces_per_box from products where product_id=sb.product_id),0)) tot
        from stock_by_location sb group by product_id) s
  where p.product_id = s.product_id;

-- A couple of pending stock-in requests (for the Approvals view)
insert into public.stock_requests (product_id, request_type, quantity, to_location_id, notes, status, requested_at) values
  (4,  'ADJUSTMENT_IN', 20, 2, '[Mary Wanjiku] restock submersible pumps', 'PENDING', now() - interval '2 hours'),
  (9,  'ADJUSTMENT_IN', 5,  1, '[John Kamau] new grinders received',       'PENDING', now() - interval '40 minutes'),
  (14, 'ADJUSTMENT_IN', 24, 3, '[Mary Wanjiku] engine oil carton',         'PENDING', now() - interval '10 minutes');

-- A few sales today + yesterday (for Dashboard / Today's sales)
insert into public.sales (sale_id, sale_date, performed_by, location_id, total_amount, item_count, status, created_at) overriding system value values
  (1, current_date, 'Raju Patel', 1, 33500, 3, 'COMPLETED', now() - interval '3 hours'),
  (2, current_date, 'Mary Wanjiku', 1, 18500, 1, 'COMPLETED', now() - interval '90 minutes'),
  (3, current_date, 'Raju Patel', 3, 7200, 1, 'COMPLETED', now() - interval '30 minutes'),
  (4, current_date - 1, 'Raju Patel', 1, 64000, 1, 'COMPLETED', now() - interval '1 day');
select setval(pg_get_serial_sequence('public.sales','sale_id'), 4, true);

insert into public.sale_items (sale_id, product_id, product_name, quantity, unit, unit_price, cost_price, line_total) values
  (1, 4, 'Pedrollo Submersible Pump 1.5HP', 1, 'piece', 18500, 14200, 18500),
  (1, 6, 'SKF 6204 ZZ Bearing', 1, 'box',   3200, 1800, 3200),
  (1, 8, 'Chloride Exide N70 Battery', 1, 'piece', 11800, 9400, 11800),
  (2, 4, 'Pedrollo Submersible Pump 1.5HP', 1, 'piece', 18500, 14200, 18500),
  (3, 10,'Makita Drill 13mm', 1, 'piece', 7200, 5500, 7200),
  (4, 2, 'Kipor 5.5kVA Generator', 1, 'piece', 64000, 52000, 64000);

-- A withdrawal today
insert into public.withdrawals (withdrawal_date, amount, reason, performed_by) values
  (current_date, 5000, 'Supplier payment - bearings', 'Raju Patel');

-- A recorded purchase
insert into public.purchases (purchase_id, supplier_id, purchase_date, total_amount, notes, status) overriding system value values
  (1, 2, current_date - 2, 156000, 'Diesel spares restock', 'COMPLETED');
select setval(pg_get_serial_sequence('public.purchases','purchase_id'), 1, true);
insert into public.purchase_items (purchase_id, product_id, quantity, unit_price, total_price, location_id) values
  (1, 1, 4, 39000, 156000, 2);
