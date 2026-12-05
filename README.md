# matter

[common matter](https://matter.0xque.com/) — a piece of clay shaped by strangers.

The same sculpture is shared by everyone. You can press, cut, soften or add to it, but you only have a small share of the material. The clay changes as people work on it, and each day's final relief remains in the archive.

## How it works

- Three.js renders a fixed-topology height field. Brush samples are spaced in material coordinates rather than screen pixels.
- The browser predicts strokes locally for responsive feedback. A Cloudflare Durable Object owns the canonical height field, stores changes in SQLite transactions, and broadcasts revision notifications over WebSockets. Browsers reconcile with the authoritative state.
- Each anonymous session gets a budget of 2% of the initial volume. The server charges the integral of absolute surface displacement, including additions and smoothing. Concurrent strokes are serialized, and repeated batch IDs are idempotent.
- A new piece starts at 00:00 UTC. Earlier days' final sculptures and their most recent 24 committed revisions remain in the archive.
- The photograph is rendered from the actual clay with an independent camera and lighting, then composited onto the aged paper.

The current identity mechanism is a secure, HttpOnly anonymous session cookie, not proof of a unique person. Clearing cookies or using a different browser can start a new identity. Stronger abuse prevention and account-level limits are possible future improvements.

## Development

Node.js 22+.

```sh
npm run dev
npm test
```

The dev server listens at http://127.0.0.1:8768 and uses the separate test room, never the production sculpture. Set `MATTER_WORKER_URL` to point the proxy at your own Worker.

## Deployment

The frontend is a static Vercel project using `public/` as its output directory. The API rewrite forwards requests to the Worker.

Deploy `backend/worker.js` as an ES-module Cloudflare Worker with `backend/clay-model.js` alongside it. Bind a SQLite-backed Durable Object namespace named `CLAY` to the exported `ClayRoom` class; use migration tag `v1` for a new deployment. For your own deployment, update the worker URL in `vercel.json` and `public/relief.js`, the allowed origins in `backend/worker.js`, and the live hostname selection in `public/relief.js`.

No database keys or access tokens belong in the browser or repository. The frontend and backend use the same material model; keep the two copies identical.

## Credits

Three.js (MIT), Inter (SIL Open Font License), clay material maps adapted from Poly Haven and ambientCG (CC0). See the license and attribution files under `public/vendor/`.
