# Atelier House

A considered storefront for independent luxury designers. The Node server serves an editorial storefront with an interactive bag, PayFast hosted checkout, and an optional NeDO simulation-adapter seam. It does not import, alter, or require the separate NeDO CUDA research repository.

## Run locally

Requires Node.js 22.13 or later (the built-in SQLite module is used for durable order records).

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). The catalog and bag work without payment credentials. Checkout stays disabled until PayFast credentials are configured. Product imagery is loaded from Unsplash; the site remains functional if remote images are blocked.

## Fitting room

Each catalog piece can be opened in the fitting room. Choose a sample silhouette or enter height, bust, waist, and hip measurements; rotate and zoom the procedural Three.js mannequin to inspect the selected piece. Measurements stay in the browser unless the shopper explicitly requests a NeDO study.

This is an honest visual prototype, not a body scan, photoreal avatar, cloth-physics result, fit guarantee, or sizing recommendation. Sample ease values are illustrative placeholders, not measured product size charts. The procedural garment surfaces are not production patterns.

For NeDO, the optional adapter exposes `GET /health` and accepts `POST /simulate` with a catalog-owned garment (`product_id`, `garment_name`, `designer`) and shopper-entered `measurements_cm` in centimetres. It returns a `job_id` and `status`; the storefront only reports that job response and does not fabricate a simulated render. A real drape preview requires the adapter to map every catalog garment to compatible garment meshes and every body profile to compatible body geometry, plus a compatible NeDO checkpoint and suitable GPU runtime. Validate those assets and results before presenting any output as realistic fit or fabric simulation.

## PayFast setup

Copy `.env.example` into your deployment environment and set:

- `PUBLIC_URL` to the public **HTTPS** origin of this app. PayFast must be able to reach its notification URL.
- `PAYFAST_MERCHANT_ID` and `PAYFAST_MERCHANT_KEY` from the merchant account.
- `PAYFAST_PASSPHRASE` to the matching PayFast signature passphrase, if one is set in the account.
- `PAYFAST_MODE=sandbox` for test payments or `PAYFAST_MODE=live` for real payments.

Restart the app after changing environment variables. The server calculates totals from its product catalog, signs checkout fields, stores orders in SQLite, validates notification signatures and PayFast's server-to-server ITN response, checks the source IP, merchant and gross amount, then marks a completed order paid. Browser return URLs alone never mark an order as paid.

The default SQLite file is `data/orders.sqlite`; set `ORDER_DATABASE_PATH` to a persistent writable volume in production. Keep one app instance per SQLite database file, back it up, and use HTTPS. If a reverse proxy changes the connecting source IP, configure `PAYFAST_TRUSTED_IP_RANGES` with the actual PayFast ranges supplied by PayFast or your trusted network setup. Never trust a client-provided forwarded-IP header.

No merchant credentials are included in this repository. The sandbox/live selection and checkout generation can be tested locally, but actual PayFast transactions and ITN delivery cannot be verified until merchant credentials and a publicly reachable HTTPS deployment are supplied.

## Optional NeDO integration

The core storefront has no CUDA, model-checkpoint, or NeDO dependency. To expose optional motion studies, set `NEDO_ADAPTER_URL` to the adapter's private service origin. The app probes `GET /health` at `/api/simulation/status`; when healthy, the fitting room offers an explicit motion-study action, which queues a job through `POST /simulate`. An unconfigured or unavailable adapter leaves the catalog, bag, and checkout unaffected.

The NeDO repository is a cloth-physics library rather than a web API. Deploy it separately behind an adapter that implements `GET /health` and accepts `{ "product_id", "garment_name", "designer", "measurements_cm" }` at `POST /simulate`, returning `{ "job_id", "status" }`. Set `NEDO_ADAPTER_TOKEN` if the private adapter requires bearer-token authentication. The adapter owns garment assets, body meshes, checkpoints, and GPU execution; no CUDA package or checkpoint is loaded by the storefront. No simulation is represented as available until the adapter responds.

## Checks

```sh
npm test
node --check server.mjs
node --check public/app.js
```
