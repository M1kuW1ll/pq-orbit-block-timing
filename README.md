# PQ-Orbit block timing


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

## After one missed block

With 8,192 attesters, the next proposer can include 256 fresh votes plus 256 older votes. The [draft split](https://github.com/ethereum/consensus-specs/blob/db79612ac83480ac57630f7dd2828418689a12c7/specs/_features/pq/beacon-chain.md#L540-L541) assigns 6,144 Core and 2,048 Orbit seats across 32 slots. Restricting the older votes to the Core leaves 192 older signatures on average. Both policies keep all 256 fresh votes.

At **25 Mbps and 2×**, these are estimated times from slot start to import across the two signature sizes.

| Included signatures | Primary propagation fit | Conservative propagation fit |
| --- | ---: | ---: |
| Ordinary block · 256 | 2.23–2.32 s | 2.59–2.79 s |
| Fresh + all older votes · 512 | 2.83–3.02 s | 3.84–4.25 s |
| Fresh + older Core votes · 448 on average | 2.68–2.85 s | 3.53–3.88 s |
| Time saved by excluding older Orbit votes | 151–175 ms | 313–363 ms |

The conservative propagation fit remains above 3 s at both sizes. The primary propagation fit moves below 3 s at 2,200 B, though the original estimate is very close to the deadline. Each saving holds the signature size and fit fixed.

[Proposal #5993](https://github.com/ethereum/consensus-specs/pull/5993) leaves late Orbit votes eligible and recommends prioritizing late Core votes that earn the target flag. [#5991](https://github.com/ethereum/consensus-specs/pull/5991), [#5992](https://github.com/ethereum/consensus-specs/pull/5992) and [#5994](https://github.com/ethereum/consensus-specs/pull/5994) exclude late Orbit votes and differ in how they treat missed rewards and penalties. These are alternative drafts.

The comparison assumes all eligible votes are available and fit the attestation group limit, with no slashing signatures or earlier backlog. At a hypothetical 16,384 seats, two full slots would fill the [1,024-signature limit](https://github.com/ethereum/consensus-specs/blob/db79612ac83480ac57630f7dd2828418689a12c7/specs/_features/pq/beacon-chain.md#L492-L502) before slashings. The model varies the signature count, reusing ordinary-slot proposal and import observations. We have no separate measurements of post-miss processing or propagation at these sizes.

[Explore the missed-block comparison](https://m1kuw1ll.github.io/pq-orbit-block-timing/#catchup) or [download the 64 default scenarios](catchup_timings.csv). With all older votes, 17 cases fall below 3 s. With only older Core votes, 20 do. The three crossings represent the same effective uplink of 12.5 Mbps per transfer at 25 Mbps / 2×, 50 Mbps / 4× and 100 Mbps / 8×. All three use the primary propagation fit and 2,200 B signatures. These are sensitivity cases, with no probability weights.

## How many signatures fit before 3 seconds?

Each cell shows the maximum number of attestation signatures per block as **primary fit / conservative fit**. The calculation uses Sepolia p95, 58.9 ms for extra signing and 43 µs per signature check. The columns show how many transfers share the proposer’s uplink equally.

| Signature | Upload | 1× | 2× | 4× | 8× |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1,894 B | 15 Mbps | 639 / 354 | 430 / 288 | 256 / 208 | 137 / 131 |
| 1,894 B | 25 Mbps | 790 / 389 | 583 / 339 | 379 / 268 | 219 / 187 |
| 1,894 B | 50 Mbps | 958 / 420 | 790 / 389 | 583 / 339 | 379 / 268 |
| 1,894 B | 100 Mbps | 1,024 / 437 | 958 / 420 | 790 / 389 | 583 / 339 |
| 2,200 B | 15 Mbps | 552 / 305 | 371 / 248 | 221 / 179 | 118 / 113 |
| 2,200 B | 25 Mbps | 682 / 335 | 503 / 292 | 327 / 231 | 189 / 161 |
| 2,200 B | 50 Mbps | 828 / 362 | 682 / 335 | 503 / 292 | 327 / 231 |
| 2,200 B | 100 Mbps | 927 / 377 | 828 / 362 | 682 / 335 | 503 / 292 |

At the [draft size of 1,894 B](https://github.com/ethereum/consensus-specs/blob/db79612ac83480ac57630f7dd2828418689a12c7/specs/_features/pq/beacon-chain.md#L382-L386), an ordinary block needs 256 signatures for 8,192 seats or 512 for 16,384. One missed proposal doubles those counts if every vote is available.

- **25 Mbps at 2×.** The primary fit allows 583 signatures, enough for all 512 votes after one miss at 8,192 seats. The conservative fit allows 339, leaving room for 83 older votes after the 256 fresh votes.
- **25 Mbps at 4×.** The two fits allow 379 and 268 signatures. Both fit the 256 fresh votes, leaving 123 or 12 places for older votes.
- **25 Mbps at 8×.** The two fits allow 219 and 187 signatures. Even an ordinary 8,192-seat block falls short by 37 or 69 places. At 50 Mbps and 8×, the per-transfer speed doubles to 6.25 Mbps, matching 25 Mbps at 4×.

The count uses unrounded import times strictly below 3,000 ms. For example, at 25 Mbps and 2× with 2,200 B signatures, the primary fit puts 503 signatures at 2,998.49 ms and 504 at 3,001.23 ms. Reserving 150 ms lowers the budget to 448. The model cannot resolve a few milliseconds of margin or guarantee timely import.

The [draft cap](https://github.com/ethereum/consensus-specs/blob/db79612ac83480ac57630f7dd2828418689a12c7/specs/_features/pq/beacon-chain.md#L492-L502) limits the result to 1,024 signatures. We assume no attester slashings and at most 16 attestation groups. Each extra signature adds the same cost to each observation at fixed settings, preserving the Sepolia ranking.

[Explore the signature budget](https://m1kuw1ll.github.io/pq-orbit-block-timing/#capacity) or [download 64 default cases](signature_capacity.csv). The CSV includes both the timing-only maximum and the capped count. Negative spare counts indicate a shortfall.

## What the devnet gossip changes tell us

The [ethPandaOps transport comparison](https://github.com/ethpandaops/pq-devnets/blob/ad52e53727e8b510d86f36c987ad71217b77149f/md/pq-devnet-4.md#L7-L25) changes aggregate proof delivery from GossipSub on devnet 2 to WOOF over Waggle on devnet 3 and announce and pull (WAP) on devnet 4. [WAP telemetry](https://github.com/ethpandaops/pq-devnets/pull/98) tracks proof requests and suppression.

The [PQ-Orbit networking draft](https://github.com/ethereum/consensus-specs/blob/db79612ac83480ac57630f7dd2828418689a12c7/specs/_features/pq/p2p-interface.md#L48-L66) removes the aggregate-proof topic, uses one subnet for individual votes and retains [GossipSub for the consensus block](https://github.com/ethereum/consensus-specs/blob/db79612ac83480ac57630f7dd2828418689a12c7/specs/_features/pq/p2p-interface.md#L198-L225). We keep both block propagation fits and the 1×, 2×, 4× and 8× upload assumptions. Proof announcements do not measure concurrent block uploads. Vote traffic may still compete for bandwidth or affect which votes are ready.

If the block itself is sent in pieces, as in [Nashatyrev’s simulation](https://github.com/Nashatyrev/jvm-libp2p/blob/waggle-proof-broadcast-vs-gossip/pq-gasper-concat-signatures.md), relay and upload can overlap. Recalibration would need publication, first complete receipt, 90% complete receipt and import times across repeated slots and proposer speeds.

## Explore the estimates

- Choose both signature sizes, 1,894 B or 2,200 B. The headline, missed-block table, signature budget and conclusion share this selection. The headline and conclusion each have a checkbox to reveal 10,000, 12,000 and 14,000 attesters.
- Select a cell in the capacity table to update the timing details and missed-block comparison. Both start at 25 Mbps and 2×.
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

The build writes `index.html`, `catchup_timings.csv`, `signature_capacity.csv` and the local `timing_components.csv`. It verifies the two regressions and checks the copy limits against the slot-level timing calculation. The tests check the report’s initial rendering, both intermediate-count controls, all signature selections, all nonempty combinations of upload filters and the 64 catch-up comparisons. Capacity tests verify the last fitting count and its successor across 3,456 settings including both deadlines, plus the 64 default rows. Both default CSVs use Sepolia p95, 58.9 ms of extra proposer signing and 43 µs per vote check.

## Inputs and provenance

- [Sepolia slot observations](data/sepolia_slots.csv) contain 45,986 derived rows from Xatu for 4–10 December 2026. The four fields are slot, compressed block bytes, milliseconds to first gossip and the import gap in milliseconds. The raw reporter event streams are excluded.
- [Local propagation bins](data/local_spread_bins.csv) contain bin midpoints, median per-slot gossip spreads and counts from [Toni Wahrstätter’s notebook](https://github.com/nerolation/glamsterdam-worst-case-block-size/blob/2bc2cad09d47492fd94638ac2d819cab9fb08c8c/payload_propagation.ipynb). Only five Local observations exceed 500 KiB, so large-block extrapolation is uncertain.
- [Model parameters](data/parameters.json) record both fitted lines and the prepared-key signing benchmark. The model uses 32 KiB of other block data, 32 slots per epoch and a 12 s slot.
- The [pinned PQ draft](https://github.com/ethereum/consensus-specs/blob/a5e2fd1458939e784acf221a68774e9f31e30f55/specs/_features/pq/beacon-chain.md#xmss) and the [original PQ-Orbit post](https://ethlabs.org/writings/pq-orbit.html) supply the two signature sizes. The [Ethlabs networking note](https://github.com/ethlabs-org/pq-orbit-swarm/blob/main/notes/analysis/2026-12-10-networking-and-block-limits.md) supplies the verification cost range.
