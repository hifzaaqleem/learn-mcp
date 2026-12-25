-- Second normal form (2NF): every column depends on the whole key, not on a part of it.
--
-- The key of sales_1nf is (org_id, order_id, product_name). These depend on only a part of it:
--   order_date, customer_name, customer_email, customer_city: on the order
--   category: on the product
--
-- Fix: a table for each part. quantity and unit_price need the whole key, so they stay together.
CREATE TABLE staging.orders_2nf (
	org_id text NOT NULL,
	order_id integer NOT NULL,
	order_date date NOT NULL,
	customer_name text NOT NULL,
	customer_email text NOT NULL,
	customer_city text NOT NULL,
	PRIMARY KEY (org_id, order_id)
);

-- If an order had two dates or customers, the primary key would refuse the second row.
INSERT INTO staging.orders_2nf
SELECT DISTINCT org_id, order_id, order_date, customer_name, customer_email, customer_city
FROM staging.sales_1nf;

CREATE TABLE staging.products_2nf (
	org_id text NOT NULL,
	product_name text NOT NULL,
	category text NOT NULL,
	-- New: what the product costs today. The price it was sold for is a different fact, below.
	list_price numeric(12, 2) NOT NULL,
	PRIMARY KEY (org_id, product_name)
);

-- DISTINCT ON keeps the first row for each product, which is its newest sale.
INSERT INTO staging.products_2nf
SELECT DISTINCT ON (org_id, product_name) org_id, product_name, category, unit_price
FROM staging.sales_1nf
ORDER BY org_id, product_name, order_date DESC, order_id DESC;

CREATE TABLE staging.order_items_2nf (
	org_id text NOT NULL,
	order_id integer NOT NULL,
	product_name text NOT NULL,
	quantity integer NOT NULL,
	unit_price numeric(12, 2) NOT NULL,
	PRIMARY KEY (org_id, order_id, product_name),
	FOREIGN KEY (org_id, order_id) REFERENCES staging.orders_2nf,
	FOREIGN KEY (org_id, product_name) REFERENCES staging.products_2nf
);

INSERT INTO staging.order_items_2nf
SELECT org_id, order_id, product_name, quantity, unit_price
FROM staging.sales_1nf;
