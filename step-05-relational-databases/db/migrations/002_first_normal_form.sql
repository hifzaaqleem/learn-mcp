-- First normal form (1NF): every cell holds one value.
--
-- Broken by product_name, category, quantity and unit_price: six rows hold several products,
-- such as 'Green Tea 200g; Dish Soap 500ml' with the quantities '14; 36'.
--
-- Fix: one row for each product in an order. Quantity and price can then be real numbers.
CREATE TABLE staging.sales_1nf (
	org_id text NOT NULL,
	order_id integer NOT NULL,
	order_date date NOT NULL,
	customer_name text NOT NULL,
	customer_email text NOT NULL,
	customer_city text NOT NULL,
	product_name text NOT NULL,
	category text NOT NULL,
	quantity integer NOT NULL,
	unit_price numeric(12, 2) NOT NULL,
	-- A row is now "this product in this order", so together they identify it.
	PRIMARY KEY (org_id, order_id, product_name)
);

INSERT INTO staging.sales_1nf
SELECT
	org_id, order_id, order_date, customer_name, customer_email, customer_city,
	line.product_name, line.category, line.quantity::integer, line.unit_price::numeric
FROM staging.flat_sales
-- Splits the four cells together: the first product gets the first quantity, and so on.
-- A cell with one value simply gives one row.
CROSS JOIN LATERAL unnest(
	string_to_array(flat_sales.product_name, '; '),
	string_to_array(flat_sales.category, '; '),
	string_to_array(flat_sales.quantity, '; '),
	string_to_array(flat_sales.unit_price, '; ')
) AS line (product_name, category, quantity, unit_price);
