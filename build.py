"""Rebuild the offline report from derived, slot-level research inputs."""
import csv
import json
import numpy as np
from timing_summary import DATA, summary

NOTEBOOK = 'https://github.com/nerolation/glamsterdam-worst-case-block-size/blob/2bc2cad09d47492fd94638ac2d819cab9fb08c8c/payload_propagation.ipynb'
EVENTS = 'https://github.com/ethereum/beacon-APIs/blob/master/apis/eventstream/index.yaml'
CHECKS = 'https://github.com/ethlabs-org/pq-orbit-swarm/blob/main/notes/analysis/2026-12-10-networking-and-block-limits.md'


def verify_regressions(inputs):
    with (DATA / 'local_spread_bins.csv').open() as f:
        bins = list(csv.DictReader(f))
    x, y, counts = np.array([
        [float(b[key]) for key in ('bin_mid_kib', 'median_spread_ms', 'blocks')]
        for b in bins
    ]).T
    assert int(counts.sum()) == 191869
    for name, weights in [('tail', x), ('count', x * counts)]:
        keep = counts > 0
        slope, intercept = np.polyfit(x[keep], y[keep], 1, w=np.sqrt(weights[keep]))
        published = inputs['fits'][name + '_weighted/Local/p90']
        # Keep the stored coefficients for consistent rounding across platforms.
        assert abs(slope - published['ms_per_kib']) < 1e-9
        assert abs(intercept - published['intercept_ms']) < 1e-7


if __name__ == '__main__':
    inputs = json.loads((DATA / 'parameters.json').read_text())
    verify_regressions(inputs)
    size = summary(inputs, NOTEBOOK, EVENTS, CHECKS)
    print(f'Built index.html ({size:,} bytes), timing_components.csv, catchup_timings.csv and signature_capacity.csv')
