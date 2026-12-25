# Step 05 notes: Relational databases and normal forms

Live server: not deployed yet

## From one spreadsheet to five tables

Stockroom's sales history arrived as one spreadsheet, `staging.flat_sales`: 178 rows for 94 orders, December 2025 to November 2026. Each migration in `db/migrations/` fixes one kind of problem.

### The problems in the flat table

I tried each one with the queries in `db/anomalies.sql`.

| Problem | Example |
|---|---|
| Update anomaly | I corrected Clifton Mart's email on one row. The other 26 rows kept the old one |
| Insert anomaly | A new product could not be added, because a row needs an order |
| Delete anomaly | Deleting order 1066 also deleted the only record of the product Saffron 1g |
| Already in the data | Bismillah Traders had two cities: Lahore on 6 orders and Faisalabad on 3 |

### First normal form (1NF)

- **Rule:** every cell holds one value.
- **Columns that break it:** `product_name`, `category`, `quantity` and `unit_price`. Six rows held several products, such as `Green Tea 200g; Dish Soap 500ml` with the quantities `14; 36`.
- **Fix** (`002_first_normal_form.sql`): one row for each product in an order. 178 rows became 184, and quantity and price became real numbers.

### Second normal form (2NF)

- **Rule:** every column depends on the whole key, not on a part of it. The key here is the company, the order and the product together.
- **Columns that break it:** `order_date`, `customer_name`, `customer_email` and `customer_city` depend only on the order. `category` depends only on the product.
- **Fix** (`003_second_normal_form.sql`): separate tables for orders, products and order lines. `quantity` and `unit_price` need both the order and the product, so they stay on the order line.
- **Still wrong:** Bismillah Traders still had two cities, because the city was still stored on every order.

### Third normal form (3NF)

- **Rule:** no column depends on another column that isn't the key.
- **Columns that break it:** in the orders table, `customer_name` and `customer_city` depend on which customer it is, not on the order.
- **Fix** (`004_third_normal_form.sql`): a `customers` table with one row for each customer. An order only points to its customer.
- **Which city is right?** The one on the newest order, so Faisalabad.
- **Categories** also got their own table. 3NF doesn't demand this, because a category is only a name here. It means that a product can't use a misspelled category.

### Nothing was lost

After the last migration there are 8 customers, 5 categories, 12 products, 94 orders and 184 order lines. The total is Rs 4,077,640 before and after, and every order's own total matches the spreadsheet.

## The copy we keep on purpose

`unit_price` is on `order_items`, although each product also has a `list_price`. They are two different facts: what the product costs today, and what it was sold for that day. Basmati Rice went from Rs 1,850 to Rs 2,000 in July. If old orders read the price from `products`, their totals would change.

## The design

```mermaid
erDiagram
    customers ||--o{ orders : places
    orders ||--o{ order_items : contains
    products ||--o{ order_items : "is sold in"
    categories ||--o{ products : groups

    customers {
        text org_id PK
        integer customer_id PK
        text name
        text email "unique in a company"
        text city
    }
    categories {
        text org_id PK
        integer category_id PK
        text name "unique in a company"
    }
    products {
        text org_id PK, FK
        integer product_id PK
        integer category_id FK
        text name "unique in a company"
        numeric list_price "price today"
    }
    orders {
        text org_id PK, FK
        integer order_id PK
        integer customer_id FK
        date order_date
    }
    order_items {
        text org_id PK, FK
        integer order_id PK, FK
        integer product_id PK, FK
        integer quantity "above zero"
        numeric unit_price "price when sold"
    }
```

- **`org_id` is the company, and it is in every key.** An order can only point to a customer of the same company. Postgres refuses anything else, even if our code has a mistake.
- **Postgres also refuses** a quantity of zero or less, a negative price, a missing value, two customers with the same email in one company, and deleting a customer who has orders. `test/node/schema.test.ts` tries each of these.
