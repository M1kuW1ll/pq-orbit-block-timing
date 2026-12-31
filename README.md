# PQ-Orbit block timing for 6,144 attesters

By Fei Wu · 31 December 2026

Open [the interactive report](index.html) locally in a browser. The HTML includes all inputs needed by the controls and works offline.

The [Izar v1.7.5 development specification](https://github.com/ethereum/consensus-specs/releases/tag/v1.7.5) sets [5,120 Core and 1,024 Orbit seats](https://github.com/ethereum/consensus-specs/blob/v1.7.5/configs/mainnet.yaml#L160-L165). At full participation, that is 192 votes per slot over 32 slots per epoch. Every vote adds a [2,264-byte XMSS signature](https://github.com/ethereum/consensus-specs/blob/v1.7.5/specs/izar/beacon-chain.md#L391). These inputs were checked against [the development branch on December 31](https://github.com/ethereum/consensus-specs/tree/fcc2faa420e03a279afd49b439e8cc03d510c324). The estimates describe a proposed configuration.

## Time from slot start to consensus block import

At 25 Mbps of proposer upload, each range spans the primary propagation fit and the conservative propagation fit. The multiplier describes how many concurrent transfers share the uplink equally until one peer receives a complete block.

| Votes included | Signatures | 1× | 2× | 4× | 8× |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary block | 192 | 2.01–2.31 s | 2.16–2.46 s | 2.46–2.76 s | 3.06–3.36 s |
| One miss, fresh and older Core | 352 on average | 2.35–3.13 s | 2.61–3.40 s | 3.14–3.93 s | 4.20–4.99 s |
| One miss, all votes | 384 | 2.41–3.29 s | 2.70–3.58 s | 3.28–4.16 s | 4.43–5.31 s |
| Two misses, full block | Up to 576 | 2.82–4.27 s | 3.24–4.70 s | 4.10–5.56 s | 5.81–7.27 s |

At 2×, leaving out older Orbit votes saves about 90 ms under the primary propagation fit and 187 ms under the conservative propagation fit. The latter still takes about 3.40 seconds. The report also covers 15, 50 and 100 Mbps. [EIP-7870](https://eips.ethereum.org/EIPS/eip-7870#bandwidth) supplies the 25 and 50 Mbps reference upload speeds.

The [Gloas timing parameters](https://github.com/ethereum/consensus-specs/blob/v1.7.5/configs/mainnet.yaml#L77-L103) set the attestation threshold at 25% of a 12 s slot. Each node [records timeliness](https://github.com/ethereum/consensus-specs/blob/v1.7.5/specs/gloas/fork-choice.md#L1016-L1028) on import. Proposer signing precedes publication. Attester signing follows head selection and falls outside the calculation. We assume previous-slot execution and data availability have finished. The separately broadcast execution payload and blobs are excluded.

## Signature capacity

Cells show maximum counts before 3 seconds under the **primary propagation fit / conservative propagation fit**. Counts include the 576-signature cap and assume enough eligible votes of the right mix.

| Proposer upload | 1× | 2× | 4× | 8× |
| --- | ---: | ---: | ---: | ---: |
| 15 Mbps | 536 / 296 | 360 / 241 | 214 / 174 | 114 / 109 |
| 25 Mbps | 576 / 326 | 489 / 284 | 318 / 224 | 184 / 156 |
| 50 Mbps | 576 / 352 | 576 / 326 | 489 / 284 | 318 / 224 |
| 100 Mbps | 576 / 366 | 576 / 352 | 576 / 326 | 489 / 284 |

At 25 Mbps and 2×, 192 fresh votes leave room for all 192 older votes under the primary propagation fit and 92 older votes under the conservative propagation fit. A 150 ms reserve reduces the latter to 66. At 8×, both propagation fits leave insufficient room even for a complete ordinary batch.

The [Izar preset](https://github.com/ethereum/consensus-specs/blob/v1.7.5/presets/mainnet/izar.yaml#L6-L24) permits 576 signatures including up to 96 from Orbit, with 16 attestation records. The [committee shuffle](https://github.com/ethereum/consensus-specs/blob/v1.7.5/specs/phase0/beacon-chain.md#L1527-L1543) acts on the [combined set](https://github.com/ethereum/consensus-specs/blob/v1.7.5/specs/izar/beacon-chain.md#L1669-L1677). The split of 160 Core and 32 Orbit per slot is an average. For three full batches within one epoch, the number of Orbit votes follows a hypergeometric distribution under a uniform shuffle. It exceeds 96 in 47.2% of those assignments. The full-block timing is conditional on a feasible mix.

The recovery calculation assumes fresh votes first, a constant per-block capacity B, no additional misses and no binding Orbit or record limits. It takes at least ⌈192 / (B − 192)⌉ successful blocks to clear one miss for B above 192. [Timely source credit](https://github.com/ethereum/consensus-specs/blob/v1.7.5/specs/gloas/beacon-chain.md#L1411-L1421) remains available for four opportunities after a single miss. A capacity of 240 allows 48 older votes per block. At 224, at least 64 older votes lose that flag. The [validator specification](https://github.com/ethereum/consensus-specs/blob/v1.7.5/specs/izar/validator.md#L404-L495) processes votes in the supplied order. Fresh-first and older-Core-only are modeling choices.

## Model and limitations

- [Sepolia observations](data/sepolia_slots.csv) contain 45,986 derived rows from Xatu, December 4–10, 2026. Each row pairs first gossip with the gap between 90% gossip and 90% block-event coverage on the same reporters. The median panel size was 17.
- We model block size as 32 KiB plus the included signatures. For each observed slot we subtract its original bytes, multiply by eight bits per byte and the transfer count, then divide by proposer upload speed. The default takes p95 over the adjusted paired inputs.
- [Propagation bins](data/local_spread_bins.csv) come from [Toni Wahrstätter’s Local block analysis](https://github.com/nerolation/glamsterdam-worst-case-block-size/blob/2bc2cad09d47492fd94638ac2d819cab9fb08c8c/payload_propagation.ipynb). The fits describe typical first-to-90% gossip spreads on a separate mainnet panel. Only five observations exceeded 500 KiB. Spread is fixed for each size and fit, so the results cannot establish a network-wide p95 or probability of late import.
- [Model parameters](data/parameters.json) include an illustrative extra 58.9 ms for proposer signing and the two propagation curves. Verification defaults to 43 µs per vote using the [Ethlabs benchmark range](https://github.com/ethlabs-org/pq-orbit-swarm/blob/main/notes/analysis/2026-12-10-networking-and-block-limits.md). Benchmarks use different parameters. Extra decoding, state processing, vote availability, transfer scheduling and post-miss changes remain uncertain.
- Each ordinary block is about 456.5 KiB. Unique block, individual vote and 64 payload timeliness committee messages average 0.719 Mbps over 12 seconds before duplicate traffic and protocol overhead. Retaining every block would take about 1.23 TB per year including raw signatures.

## Rebuild and verify

Use Python with NumPy and Node.js 18 or later. The rebuild runs offline after installing dependencies.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python build.py
node test.js
```

The build combines [the page template](report.html), the stylesheet, the timing calculations and embedded JavaScript. It verifies the regression coefficients, recomputes the signature budgets and checks the fractional upload limits against the observed slot ranks.

- [Catch-up timing CSV](catchup_timings.csv) contains 32 scenarios, each with times for 192, 352, 384 and 576 signatures.
- [Signature capacity CSV](signature_capacity.csv) contains 32 scenarios with timing-only and capped budgets, spare capacity, a 150 ms reserve and recovery bounds. Empty recovery values indicate insufficient capacity for that calculation.
- The build also writes a local timing_components.csv covering the full 3,456 combinations of block size, transfer count, upload speed, propagation fit, percentile, signing allowance and verification cost.
