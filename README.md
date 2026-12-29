# Texas Clothing Brand Store

A responsive ecommerce storefront built with plain HTML5, CSS3, and vanilla JavaScript — backed by a **Node.js + Express REST API** with a persistent **SQLite (`node:sqlite`) / MongoDB** database layer.

## Running the backend

Requires [Node.js 22.5+](https://nodejs.org) (tested on Node 24) for the built-in SQLite engine (`node:sqlite`). No external database server is required — if MongoDB is unavailable, the backend automatically uses a persistent local SQLite database stored at `backend/data/store.db`.

```bash
cd backend
npm install

# 1. Configure the server (optional — defaults work out of the box):
cp .env.example .env
#    DB_ENGINE=auto   → tries MongoDB first, falls back to SQLite if unreachable
#    DB_ENGINE=sqlite → always use backend/data/store.db
#    DB_ENGINE=mongo  → require MongoDB (uses MONGO_URI or ../atlas-credentials.env)

# 2. Seed / reset the product catalog (optional — auto-seeds if empty on start):
npm run seed

# 3. Start the server (serves the storefront AND the REST API):
npm start
# then open http://localhost:8080 in your browser
```

The server serves the storefront and API from the same origin. On first start it automatically creates/verifies the admin account (`ADMIN_EMAIL` / `ADMIN_PASSWORD` from `backend/.env`, defaulting to `admin123@gmail.com` / `admin123`) and seeds the 16 catalog products if the database is empty.

### API overview

| Method | Endpoint | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Server & active database engine status (`sqlite` / `mongodb`) |
| `GET` | `/api/auth/me` | Auth | Current signed-in user profile |
| `POST` | `/api/auth/register` | Public | Create a customer account |
| `POST` | `/api/auth/login` | Public | Login and receive a JWT |
| `GET` | `/api/products` | Public | Product catalog (supports `?category=`, `?tag=`, `?q=`, `?sort=`) |
| `GET` | `/api/products/:id` | Public | Single product |
| `POST` | `/api/products` | Admin | Create a product |
| `PUT` | `/api/products/:id` | Admin | Update a product (e.g. stock, price) |
| `DELETE` | `/api/products/:id` | Admin | Delete a product |
| `PUT` | `/api/cart/:clientId` | Public | Sync cart snapshot (empty carts are removed automatically) |
| `GET` | `/api/cart` | Admin | Active non-empty carts |
| `POST` | `/api/orders` | Public | Place an order (validates shipping & stock, computes totals server-side) |
| `GET` | `/api/orders/mine` | Auth | Logged-in customer's order history |
| `GET` | `/api/orders` | Admin | All orders |
| `PATCH` | `/api/orders/:id` | Admin | Update order status |
| `POST` | `/api/subscribers` | Public | Newsletter sign-up |
| `GET` | `/api/subscribers` | Admin | All subscribers |
| `GET` | `/api/dashboard` | Admin | Aggregate metrics for the admin dashboard |

### Front-end / back-end behaviour

Every client call **prefers the backend database** and only falls back to `localStorage` if the API is unreachable (so `4xx` validation/stock errors are always shown accurately).

## Running statically (frontend only, no backend)

```bash
cd frontend
python3 -m http.server 8080
```

## Admin dashboard

Open `http://localhost:8080/admin` (redirects to `http://localhost:8080/admin-login.html` when not authenticated) and sign in with the admin account configured in `backend/.env`:

```
Email:    admin123@gmail.com
Password: admin123
```

The dashboard shows the active database engine badge (`DB: SQLITE` or `DB: MONGODB`), catalog stats, category charts, order management (with live status updates), active carts, users, newsletter subscribers, and product inventory (add product, update stock, delete product).

## Notes

- Prices are in NPR (`Rs`) with flat domestic shipping of `Rs 250` (free over `Rs 15,000`) and `13%` VAT (`TAX_RATE = 0.13` in both `backend/src/routes/orders.js` and `frontend/js/cart.js`).
- Cart state persists in `localStorage` under `tcb_cart` and syncs to the database; wishlist persists under `tcb_wishlist`.
- Local SQLite database files live in `backend/data/` (gitignored).
