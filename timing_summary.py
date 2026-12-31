"""Build a standalone Izar timing report from paired Sepolia observations."""
import csv
import json
import math
import re
from pathlib import Path
import subprocess

import numpy as np

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
SPEC = 'https://github.com/ethereum/consensus-specs/blob/v1.7.5/'
GITHUB = 'https://github.com/M1kuW1ll/pq-orbit-block-timing'
CORE, ORBIT, SLOTS = 5120, 1024, 32
FRESH = (CORE + ORBIT) // SLOTS
SIG, PTC, CAP, ORBIT_CAP, GROUPS = 2264, 64, 576, 96, 16
OLDER_CORE = FRESH + CORE // SLOTS
SIGNATURES = [FRESH, OLDER_CORE, FRESH * 2, FRESH * 3]
FITS = {'tail': 'Primary propagation fit', 'count': 'Conservative propagation fit'}
SPEEDS, PATTERNS = [15, 25, 50, 100], [1, 2, 4, 5, 8]
DEFAULT_PATTERN = 4
PERCENTILES, CHECKS = [95, 90, 99], [43, 26, 0]


def panel_rows():
    with (DATA / 'sepolia_slots.csv').open() as f:
        return [{k: int(v) for k, v in r.items()} for r in csv.DictReader(f)]


def build_timings(inputs, panel):
    """The adjustment for the observed block is the only size term that varies by slot."""
    rows = []
    for u in SPEEDS:
        for k in PATTERNS:
            ordered = sorted(panel, key=lambda r: r['first_ms'] + r['rank_gap_ms']
                             - 8 * k * r['size_bytes'] / (1000 * u))
            for p in PERCENTILES:
                ref = ordered[math.ceil(len(panel) * p / 100) - 1]
                for q in SIGNATURES:
                    kib = 32 + q * SIG / 1024
                    transfer = k * 8 * (kib * 1024 - ref['size_bytes']) / (1000 * u)
                    for fit in FITS:
                        co = inputs['fits'][fit + '_weighted/Local/p90']
                        spread = co['intercept_ms'] + kib * co['ms_per_kib']
                        base = ref['first_ms'] + ref['rank_gap_ms'] + transfer + spread
                        rows.append(dict(attesters=CORE + ORBIT, signatures=q, signature_bytes=SIG, fit=fit,
                            upload_mbps=u, kappa=k, block_pct=p, block_kib=kib, reference_slot=ref['slot'],
                            sample_bytes=ref['size_bytes'], first_ms=ref['first_ms'], import_gap_ms=ref['rank_gap_ms'],
                            extra_transfer_ms=transfer, spread_ms=spread, subtotal_ms=base))
    return rows


def copy_limits(rows, signing, panel):
    """Re-rank at the exact crossing for each case, including fractional multipliers."""
    paired = np.array([i['first_ms'] + i['rank_gap_ms'] for i in panel])
    observed = np.array([i['size_bytes'] for i in panel])
    indices = [len(panel) - math.ceil(len(panel) * p / 100) for p in PERCENTILES]
    limits = {}
    for row in rows:
        if (row['kappa'], row['upload_mbps'], row['block_pct']) != (1, 25, 95):
            continue
        extra = row['block_kib'] * 1024 - observed
        assert extra.min() > 0
        for x in signing:
            for v in CHECKS:
                fixed = paired + row['spread_ms'] + x + row['signatures'] * v / 1000
                crossings = np.partition((3000 - fixed) * 1000 / (8 * extra), indices)
                for p, j in zip(PERCENTILES, indices):
                    val = float(crossings[j])
                    ranked = fixed + 8 * extra * val / 1000
                    pos = len(panel) - j - 1
                    assert abs(np.partition(ranked, pos)[pos] - 3000) < 1e-6
                    group = limits.setdefault(f'{p}/{x}/{v}', {}).setdefault(row['signatures'], {})
                    group[row['fit']] = val
    assert len(limits) == 27
    assert all(set(group) == set(SIGNATURES) for group in limits.values())
    return limits


def write_csv(name, columns, rows):
    with (ROOT / (name + '.csv')).open('w', newline='') as f:
        writer = csv.writer(f, lineterminator='\n')
        writer.writerow(columns)
        writer.writerows(rows)


def export(rows, inputs, signing):
    catchup, capacity, components = [], [], []
    grouped = {}
    for r in rows:
        for x in signing:
            for v in CHECKS:
                total = r['subtotal_ms'] + x + r['signatures'] * v / 1000
                components.append(dict(r, fit=FITS[r['fit']], signing_allowance_ms=x,
                    verify_us=v, verification_ms=v*r['signatures']/1000,
                    total_ms=total, before_3000ms=total < 3000))
        if r['block_pct'] == 95:
            key = r['upload_mbps'], r['kappa'], r['fit']
            grouped.setdefault(key, {})[r['signatures']] = (
                r['subtotal_ms'] + signing[0] + CHECKS[0]*r['signatures']/1000)
    for (u, k, fit), t in grouped.items():
        prefix = [u, k, SIG, FITS[fit]]
        cases = [t[FRESH], t[2*FRESH], t[OLDER_CORE], t[2*FRESH] - t[OLDER_CORE], t[3*FRESH]]
        catchup.append(prefix + [round(v, 3) for v in cases])
        slope = inputs['fits'][fit + '_weighted/Local/p90']['ms_per_kib']
        step = SIG * (8*k/(1000*u) + slope/1024) + CHECKS[0]/1000
        fixed = t[FRESH] - FRESH * step

        def limit(deadline):
            n = math.ceil((deadline - fixed) / step) - 1
            assert fixed + n*step < deadline <= fixed + (n+1)*step
            return n

        raw = limit(3000)
        b = min(CAP, max(0, raw))
        spare = b - FRESH
        capacity.append(prefix + [raw, b, round(fixed + b*step, 6), round(fixed + (b+1)*step, 6),
            spare, b - 2*FRESH, min(CAP, max(0, limit(2850))),
            math.ceil(FRESH/spare) if spare > 0 else '',
            max(0, FRESH - 4*spare) if spare >= 0 else ''])
    assert len(catchup) == len(capacity) == len(SPEEDS) * len(PATTERNS) * len(FITS)
    shared = ['upload_mbps', 'upload_multiplier', 'signature_bytes', 'propagation']
    write_csv('catchup_timings', shared + ['ordinary_192_ms', 'one_miss_all_384_ms',
        'one_miss_late_core_only_352_ms', 'modeled_saving_ms', 'two_misses_up_to_576_ms'], catchup)
    write_csv('signature_capacity', shared + ['timing_only_max', 'max_signatures', 'import_ms_at_max',
        'import_ms_at_max_plus_one', 'spare_after_192', 'spare_after_384', 'max_with_150ms_reserve',
        'blocks_to_clear_one_miss', 'min_older_votes_losing_source'], capacity)
    write_csv('timing_components', list(components[0]), [r.values() for r in components])


def initial_view(script, payload):
    js = script.split('// Browser controls')[0] + """
const model=JSON.parse(require('fs').readFileSync(0,'utf8'));
process.stdout.write(JSON.stringify(calculate(model, model.defaults)));"""
    return json.loads(subprocess.run(['node', '-e', js], input=payload, text=True,
                                     capture_output=True, check=True).stdout)


def summary(inputs, notebook, events, check_source):
    panel = panel_rows()
    assert len(panel) == 45986
    rows = build_timings(inputs, panel)
    bench = inputs['crypto']['prepared_key_signing_ms']
    median, high = bench['p50_ms'], bench['p95_ms']
    signing = [median, high, 0]
    export(rows, inputs, signing)
    limits = copy_limits(rows, signing, panel)
    defaults = dict(up=25, k=DEFAULT_PATTERN, percent=95, sign=median, verify=43, scenario=FRESH)
    payload = json.dumps(dict(rows=rows, limits=limits, defaults=defaults, cap=CAP, sig=SIG,
                              patterns=PATTERNS, speeds=SPEEDS,
                              fresh=FRESH, coreOnly=OLDER_CORE, fits=FITS), separators=(',', ':'))
    style = (ROOT / 'timing_summary.css').read_text()
    script = (ROOT / 'timing_summary.js').read_text()
    view = initial_view(script, payload)
    # Only the 3-batch, same-epoch case. Mixed epochs need separate distributions.
    offered = 3 * FRESH
    total = math.comb(CORE + ORBIT, offered)
    over = [math.comb(ORBIT, x)*math.comb(CORE, offered-x) for x in range(ORBIT_CAP+1, offered+1)]
    chance, excess = 100*sum(over)/total, sum(i*t for i, t in enumerate(over, 1))/total
    raw = FRESH * SIG
    block, votes, messages = 32768 + raw, FRESH * (SIG+144), PTC * (SIG+50)
    per_year = 365*86400/12
    spec, repo = SPEC, GITHUB
    source = (ROOT / 'report.html').read_text()
    # Plain substitutions keep markup separate from the calculations and the JS payload.
    pattern_options = ''.join(
        f'<option value="{k}"{" selected" if k == DEFAULT_PATTERN else ""}>{k}×</option>'
        for k in PATTERNS)
    pattern_headers = ''.join(f'<th scope="col">{k}×</th>' for k in PATTERNS)
    values = dict(view, spec=spec, repo=repo, notebook=notebook, events=events, checks=check_source,
                  pattern_options=pattern_options, pattern_headers=pattern_headers,
                  median=median, high=high, chance=f'{chance:.1f}', excess=f'{excess:.1f}',
                  block_kib=f'{block/1024:,.1f}', vote_kib=f'{votes/1024:,.1f}',
                  ptc_kib=f'{messages/1024:,.1f}', avg_mbps=f'{(block+votes+messages)*8/12/1e6:.3f}',
                  signatures_tb=f'{raw*per_year/1e12:.2f}', blocks_tb=f'{block*per_year/1e12:.2f}',
                  cache_mb=f'{votes*64/1e6:.1f}', style=style, payload=payload, script=script)
    page = re.sub(r'\{\{(\w+)\}\}', lambda match: str(values[match[1]]), source)
    assert all('id="' + key + '"' in source and '{{' + key + '}}' in source for key in view)
    assert '{{' not in page
    (ROOT / 'index.html').write_text(page)
    return len(page.encode())
