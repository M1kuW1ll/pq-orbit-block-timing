# PQ-Orbit block timing

By **Fei Wu**

How long does a consensus block take to import with 8,192 or 16,384 attesters per epoch?

**[Open the interactive report](https://m1kuw1ll.github.io/pq-orbit-block-timing/)**

For offline use, download [index.html](index.html) and open it in a browser. It contains the report and its data. No account or API key is needed.

## Results at 25 Mbps

Estimated seconds from slot start to consensus block import for ordinary slots. Each range covers the primary propagation fit and the conservative propagation fit, with 1,894 B and 2,200 B signatures.

| Attesters per epoch | 1× | 2× | 4× | 8× |
| --- | ---: | ---: | ---: | ---: |
| 8,192 | 2.06–2.60 s | 2.23–2.79 s | 2.56–3.18 s | 3.22–3.94 s |
| 16,384 | 2.51–3.87 s | 2.83–4.25 s | 3.47–4.99 s | 4.75–6.47 s |

**8,192 attesters.** All four estimates are below 3 s at 1× and 2×. At 4× only the conservative propagation fit with 2,200 B exceeds the deadline. At 8× all four exceed it.

**16,384 attesters.** At 1× only the primary propagation fit meets the deadline, with either signature size. At 2× only the primary propagation fit with 1,894 B meets it. All estimates exceed 3 s at 4× and 8×.

The multiplier describes the delay until the first complete transfer if concurrent uploads share the proposer’s uplink equally. The model does not measure how a real proposer schedules transfers. [EIP-7870](https://eips.ethereum.org/EIPS/eip-7870#bandwidth) provides the 25 and 50 Mbps reference speeds. The report also covers 15 and 100 Mbps.

## Explore the estimates

- Choose both signature sizes, 1,894 B or 2,200 B. The headline and conclusion share this selection. Each table has its own checkbox to reveal 10,000, 12,000 and 14,000 attesters.
- Filter the detailed timing and component tables by upload pattern. Both summary tables always show all four patterns.
- Adjust extra proposer signing time, verification cost, upload speed and the Sepolia timing percentile. The copy limits show how much upload delay each scenario can absorb before reaching 3 s.

## What the model measures

The calculation pairs the first gossip event with the gap between 90% gossip coverage and 90% import coverage on the same Sepolia reporters. It adds upload time for the extra bytes, a typical mainnet propagation spread, extra proposer signing and vote checks. It then ranks the resulting slot times. The default uses the 95th percentile of the adjusted Sepolia observations. The propagation spread is fixed for a given size and fit, so these estimates cannot establish the probability of a late PQ block.

The 3 s target applies to import. Attesters sign after selecting the head. The calculation assumes previous-slot execution and data availability have finished and excludes the separately broadcast execution payload and blobs. Extra processing of large blocks remains unmeasured.

## Rebuild and test

The repository includes derived observations and benchmark parameters. Rebuilding needs Python with NumPy and Node.js. The build runs offline after installing dependencies.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python build.py
node test.js
```

The build writes `index.html` and `timing_components.csv`. It verifies the two regressions and checks the copy limits against the slot-level timing calculation. The tests check the report’s initial rendering, both intermediate-count controls, all signature selections and all nonempty combinations of upload filters.

## Inputs and provenance

- [Sepolia slot observations](data/sepolia_slots.csv) contain 45,986 derived rows from Xatu for 4–10 December 2026. The four fields are slot, compressed block bytes, milliseconds to first gossip and the import gap in milliseconds. The raw reporter event streams are excluded.
- [Local propagation bins](data/local_spread_bins.csv) contain bin midpoints, median per-slot gossip spreads and counts from [Toni Wahrstätter’s notebook](https://github.com/nerolation/glamsterdam-worst-case-block-size/blob/2bc2cad09d47492fd94638ac2d819cab9fb08c8c/payload_propagation.ipynb). Only five Local observations exceed 500 KiB, so large-block extrapolation is uncertain.
- [Model parameters](data/parameters.json) record both fitted lines and the prepared-key signing benchmark. The model uses 32 KiB of other block data, 32 slots per epoch and a 12 s slot.
- The [pinned PQ draft](https://github.com/ethereum/consensus-specs/blob/a5e2fd1458939e784acf221a68774e9f31e30f55/specs/_features/pq/beacon-chain.md#xmss) and the [original PQ-Orbit post](https://ethlabs.org/writings/pq-orbit.html) supply the two signature sizes. The [Ethlabs networking note](https://github.com/ethlabs-org/pq-orbit-swarm/blob/main/notes/analysis/2026-12-10-networking-and-block-limits.md) supplies the verification cost range.
