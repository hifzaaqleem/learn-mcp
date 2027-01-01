-- list_orders reads one company's orders, newest first, and starts again where the last page ended.
-- In this order Postgres goes straight to that place, instead of sorting all the company's orders.
CREATE INDEX ON orders (org_id, order_date DESC, order_id DESC);
