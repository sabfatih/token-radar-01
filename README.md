# Token Radar

[![Make Fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/sabfatih/token-radar-01/rank.svg)](https://make.fun/c/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/sabfatih/token-radar-01/reward.svg)](https://make.fun/c/token-radar-01)

A token launch radar for the [make.fun](https://make.fun/c/token-radar-01) bounty `token-radar-01`. It prices every pre-token protocol in a sealed DefiLlama snapshot by implied launch value, and shows a farm plan for each one.

## How it works

`main.ts` (Node 22, standard library only) reads `input/snapshot.json`, prices every rankable pre-token protocol with the radar-2 model, and writes the board, the dashboard data, the dashboard and the dossier to `/output`.

The radar-2 model prices a protocol from the snapshot alone:

```
implied = round(tvl_usd x peer_multiple(category)
  x (1 + clamp(change_7d, -60, 120) / 100 x 0.5)
  x (0.6 + min(age_days, 1095) / 1095 x 0.4)
  x (1 + 0.05 x extra chains, at most 1.20))
```

The peer multiple is the median market-cap-to-TVL ratio of the live-token protocols in the same category, worked out from the snapshot while the program runs; a category with fewer than three live peers borrows the whole-market median, clamped to 0.05-0.80. Wrapped, staked and bridged products are left out entirely, so a launch that already trades in another form never ranks as a launch still to come.

The board covers all 198 rankable pre-token protocols in the snapshot: the 40 watchlist protocols at $50M TVL and above, plus 158 early finds below that floor. Live-token protocols are set aside with their market caps shown.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Then open `out/dashboard/index.html` in a browser. It renders offline: every byte it shows is in `out/data.js`.

## Layout

- `main.ts` — the entrypoint: reads the snapshot, writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json`.
- `lib/model.ts` — the radar-2 model, the farm plans and the board checks.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied byte for byte from the kit.
- `dashboard/` — the static page: `index.html`, `app.css`, `app.js`.
- `screenshots/` — the board, a protocol detail view and a filtered view.

## License

MIT. See [LICENSE](LICENSE).
