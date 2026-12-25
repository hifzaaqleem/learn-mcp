-- The three problems of a flat table, to run by hand on the step-05-dev branch, for example in
-- Neon's SQL Editor. Not a migration. Each part ends in ROLLBACK, so nothing is changed.
-- Run one part at a time, and predict its result first.

-- 0. Already in the data: one customer, two cities. Which one is right?
SELECT customer_name, customer_city, count(DISTINCT order_id) AS orders, max(order_date) AS last_order
FROM staging.flat_sales
WHERE org_id = 'demo' AND customer_name = 'Bismillah Traders'
GROUP BY customer_name, customer_city
ORDER BY last_order;

-- 1. Update anomaly: one fact is stored many times, so a change can miss some copies.
-- Clifton Mart has a new email address, and somebody corrects only the row they are looking at.
BEGIN;
UPDATE staging.flat_sales SET customer_email = 'new@cliftonmart.example'
WHERE org_id = 'demo' AND row_no = 6;
SELECT customer_email, count(*) AS rows
FROM staging.flat_sales
WHERE org_id = 'demo' AND customer_name = 'Clifton Mart'
GROUP BY customer_email
ORDER BY rows;
ROLLBACK;

-- 2. Insert anomaly: a new product can't be stored until somebody orders it.
-- This fails on purpose: a row needs an order, a customer and a quantity.
BEGIN;
INSERT INTO staging.flat_sales (org_id, row_no, product_name, category, unit_price)
VALUES ('demo', 1000, 'Honey 500g', 'Spreads', '950');
ROLLBACK;

-- 3. Delete anomaly: deleting one fact loses another.
-- Order 1066 is cancelled. It is the only order with saffron, so the product is gone too.
BEGIN;
SELECT product_name, category, unit_price FROM staging.flat_sales
WHERE org_id = 'demo' AND product_name = 'Saffron 1g';
DELETE FROM staging.flat_sales WHERE org_id = 'demo' AND order_id = 1066;
SELECT count(*) AS saffron_rows_left FROM staging.flat_sales
WHERE org_id = 'demo' AND product_name = 'Saffron 1g';
ROLLBACK;
