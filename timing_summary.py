"""Create the short PQ Orbit timing report from the paired event study."""
import csv
import json
import math
import subprocess
import numpy as np
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT/'data'
SEATS = [8192, 10000, 12000, 14000, 16384]
FIT_NAMES = {'tail':'Primary propagation fit', 'count':'Conservative propagation fit'}
VARIANTS = [('tail',1894), ('tail',2200), ('count',1894), ('count',2200)]
UPLOADS = [50,15,25,100]
UPLOAD_OPTIONS = [
    (50, '50 Mbps — local block builders (EIP-7870)'),
    (25, '25 Mbps — attesters and MEV-Boost validators (EIP-7870)'),
    (15, '15 Mbps — bandwidth-constrained scenario'),
    (100, '100 Mbps — well-connected proposer'),
]
EIP_7870 = 'https://eips.ethereum.org/EIPS/eip-7870#bandwidth'
PQ_ORBIT = 'https://ethlabs.org/writings/pq-orbit.html'
ORBIT_SPEC = 'https://github.com/ethereum/consensus-specs/blob/db79612ac83480ac57630f7dd2828418689a12c7/specs/_features/pq/'
ORBIT_PR = 'https://github.com/ethereum/consensus-specs/pull/'
DEVNETS = 'https://github.com/ethpandaops/pq-devnets/blob/ad52e53727e8b510d86f36c987ad71217b77149f/md/pq-devnet-4.md#L7-L25'
CORE, ORBIT = 6144, 2048
FRESH = (CORE + ORBIT) // 32
LATE_CORE = CORE // 32  # Mean across committee assignments.
PERCENTILES = [95,90,99]
MULTIPLIERS = [1,2,4,8]
K_NAMES = {1:'One copy first', 2:'Two equal uploads', 4:'Four equal uploads', 8:'Eight equal uploads at the mesh target'}
def pattern_controls():
    choices=''.join(f'<label title="{K_NAMES[k]}"><input type="checkbox" name="k" value="{k}" checked> {k}×</label>' for k in MULTIPLIERS)
    return f'<fieldset class="patterns" id="patterns"><legend>Proposer upload pattern</legend>{choices}</fieldset>'

def signature_control(section):
    return f"""<label class="pick">Signature size <select id="{section}Size" aria-controls="headline comparison afterMiss capacityGrid capacityTable verdict decision primarydecision">
<option value="both">Both sizes</option><option value="1894">1,894 B</option><option value="2200">2,200 B</option></select></label>"""

def summary_controls(section):
    expand_id, table = ('expand','headline') if section=='headline' else ('expandConclusion','comparison')
    return f"""<div class="line summary-controls">
{signature_control(section)}
<label class="expand"><input type="checkbox" id="{expand_id}" aria-controls="{table}"> Show 10,000, 12,000 and 14,000</label></div>"""

def panel_rows():
    with (DATA/'sepolia_slots.csv').open() as f:
        return [{k:int(row[k]) for k in ['slot','first_ms','rank_gap_ms','size_bytes']}
                for row in csv.DictReader(f)]

def copy_limits(data, signing):
    """Solve each slot before ranking. The threshold scales linearly with Mbps."""
    panel=panel_rows()
    paired=np.array([i['first_ms']+i['rank_gap_ms'] for i in panel])
    observed=np.array([i['size_bytes'] for i in panel])
    # T_(r) < 3000 iff the r-th largest slot limit is above the tested multiplier.
    indices=[len(panel)-math.ceil(len(panel)*p/100) for p in PERCENTILES]
    limits={}
    for row in data:
        if (row['kappa'],row['upload_mbps'],row['block_pct'])!=(1,25,95):continue
        extra_bytes=row['block_kib']*1024-observed
        assert np.min(extra_bytes)>0
        for x in signing:
            for v in [43,26,0]:
                fixed=paired+row['spread_ms']+x+row['signatures']*v/1000
                per_mbps=(3000-fixed)*1000/(8*extra_bytes)
                selected=np.partition(per_mbps,indices)
                for p,j in zip(PERCENTILES,indices):
                    val=float(selected[j])
                    # Check the original time order statistic at the computed crossing.
                    ranked=fixed+8*extra_bytes*val/1000
                    assert abs(np.partition(ranked,len(panel)-j-1)[len(panel)-j-1]-3000)<1e-6
                    group=limits.setdefault(f'{p}/{x}/{v}',{}).setdefault(row['attesters'],{})
                    group.setdefault(row['fit'],[]).append(val)
    for group in limits.values():
        assert len(group)==len(SEATS)
        for fits in group.values():
            assert set(fits)==set(FIT_NAMES)
            assert all(len(vals)==2 and vals[0]>vals[1] for vals in fits.values())
    return limits

def initial_view(script,payload,median):
    # Reuse the interactive rendering code for static readers and printing.
    defaults=dict(up=25,percent=95,sign=median,verify=43,bytes=1894,ks=MULTIPLIERS)
    js=script.split('// Browser controls')[0]+"""
const model=JSON.parse(require('fs').readFileSync(0,'utf8'));
process.stdout.write(JSON.stringify(calculate(model,"""+json.dumps(defaults)+")));"
    return json.loads(subprocess.run(['node','-e',js],input=payload,text=True,capture_output=True,check=True).stdout)

def build_timings(result):
    panel=panel_rows()
    rows, catchup = [], []
    for k in MULTIPLIERS:
        for u in UPLOADS:
            ordered = sorted(panel, key=lambda r:r['first_ms']+r['rank_gap_ms']-8*k*r['size_bytes']/(1000*u))
            for p in PERCENTILES:
                ref = ordered[math.ceil(len(panel)*p/100)-1]
                scenarios = [(n, math.ceil(n/32), rows) for n in SEATS]
                # The other two catch-up comparators already exist as ordinary rows
                # at 8,192 (256 signatures) and 16,384 (512 signatures).
                scenarios.append((CORE + ORBIT, FRESH + LATE_CORE, catchup))
                for n, q, target in scenarios:
                    for fit,sig in VARIANTS:
                        kib = 32 + q*sig/1024
                        transfer = k*8*(kib*1024-ref['size_bytes'])/(1000*u)
                        co = result['fits'][f'{fit}_weighted/Local/p90']
                        spread = co['intercept_ms']+kib*co['ms_per_kib']
                        base = ref['first_ms']+ref['rank_gap_ms']+transfer+spread
                        target.append(dict(attesters=n, signatures=q, signature_bytes=sig, fit=fit,
                            upload_mbps=u, kappa=k, block_pct=p, block_kib=kib, reference_slot=ref['slot'],
                            sample_bytes=ref['size_bytes'], first_ms=ref['first_ms'], import_gap_ms=ref['rank_gap_ms'],
                            extra_transfer_ms=transfer, spread_ms=spread, subtotal_ms=base))
    return rows, catchup

def write_catchup_csv(data, catchup, total):
    """Paired comparisons at the published default percentile and CPU settings."""
    rows = {}
    for r in data + catchup:
        if r['block_pct'] == 95 and r['signatures'] in (FRESH, 2*FRESH, FRESH+LATE_CORE):
            key = tuple(r[k] for k in ('upload_mbps','kappa','signature_bytes','fit'))
            rows.setdefault(key, {})[r['signatures']] = total(r)
    assert len(rows) == 64
    with (ROOT/'catchup_timings.csv').open('w', newline='') as out:
        writer = csv.writer(out, lineterminator='\n')
        writer.writerow(['upload_mbps','upload_multiplier','signature_bytes','propagation',
                         'ordinary_256_ms','one_miss_all_512_ms',
                         'one_miss_late_core_only_448_ms','modeled_saving_ms'])
        for (u,k,sig,fit), times in sorted(rows.items()):
            full, core = times[2*FRESH], times[FRESH+LATE_CORE]
            assert times[FRESH] < core < full
            writer.writerow([u,k,sig,FIT_NAMES[fit], *[round(t,3) for t in
                            (times[FRESH],full,core,full-core)]])

def write_capacity_csv(data, total, inputs):
    """Invert the same affine cost curve at the default CPU settings and percentile."""
    output = []
    for r in data:
        if r['block_pct'] != 95 or r['signatures'] != FRESH:
            continue
        speed, k, sig, fit = (r[x] for x in ('upload_mbps','kappa','signature_bytes','fit'))
        slope = inputs['fits'][fit+'_weighted/Local/p90']['ms_per_kib']
        step = sig * (8*k/(1000*speed) + slope/1024) + 43/1000
        fixed = total(r) - FRESH*step
        def limit(deadline):
            n = math.ceil((deadline-fixed)/step)-1
            assert fixed+n*step < deadline <= fixed+(n+1)*step
            return n
        raw = limit(3000)
        budget = min(1024, max(0, raw))
        output.append([speed,k,sig,FIT_NAMES[fit],raw,budget,
                       round(fixed+budget*step,6),round(fixed+(budget+1)*step,6),
                       budget-256,budget-512,min(1024,max(0,limit(2850)))])
    assert len(output) == 64
    with (ROOT/'signature_capacity.csv').open('w',newline='') as out:
        writer = csv.writer(out,lineterminator='\n')
        writer.writerow(['upload_mbps','upload_multiplier','signature_bytes','propagation',
                         'timing_only_max','max_signatures','import_ms_at_max','import_ms_at_max_plus_one',
                         'spare_after_256','spare_after_512','max_with_150ms_reserve'])
        writer.writerows(sorted(output))

def summary(result, cost_table, notebook, events, check_source, spec):
    data, catchup = build_timings(result)
    signing = result['crypto']['prepared_key_signing_ms']
    median, high = signing['p50_ms'], signing['p95_ms']
    def total(r,x=median,v=43):return r['subtotal_ms']+x+r['signatures']*v/1000
    write_catchup_csv(data, catchup, total)
    write_capacity_csv(data, total, result)
    with (ROOT/'timing_components.csv').open('w',newline='') as f:
        rows = [dict(**r,signing_allowance_ms=x,verify_us=v,verification_ms=v*r['signatures']/1000,
            total_ms=total(r,x,v),before_3000ms=total(r,x,v)<3000)
            for r in data for x in [median,high,0] for v in [43,26,0]]
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows({**row, 'fit': FIT_NAMES[row['fit']]} for row in rows)
    limits=copy_limits(data,[median,high,0])
    payload=json.dumps(dict(rows=data,catchup=catchup,limits=limits),separators=(',',':'))
    style=(ROOT/'timing_summary.css').read_text()
    script=(ROOT/'timing_summary.js').read_text()
    view=initial_view(script,payload,median)
    title='PQ-Orbit block timing for 8,192 vs 16,384 attesters at 15, 25 and 50 Mbps'
    page=f'''<!DOCTYPE html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="author" content="Fei Wu">
<title>{title}</title><style>{style}</style></head><body>
<main>
<header><div class="kicker">Ethereum &nbsp; / &nbsp; PQ-Orbit</div>
<h1>PQ-Orbit block timing for 8,192 vs 16,384 attesters at <span>15, 25 and 50 Mbps</span></h1>
<p class="byline">By <strong>Fei Wu</strong> &nbsp;·&nbsp; Updated <time datetime="2026-12-14">14 December 2026</time></p>
<p class="lead">Can a node import the consensus block within 3 seconds of slot start?</p>
<p>These ordinary blocks carry one slot of votes. The proposer’s uplink serves one transfer at <b>1×</b> or splits equally across two, four or eight simultaneous transfers at <b>2×</b>, <b>4×</b> or <b>8×</b>.</p>
<nav class="jump" aria-label="Report sections"><a href="#catchup">After one missed block</a><a href="#capacity">Signature capacity</a><a href="#devnets">Devnet gossip changes</a><a href="#conclusion">Conclusion</a></nav>
{summary_controls('headline')}
<div class="tablewrap"><table id="headline" aria-label="Estimated seconds from slot start to block import by proposer upload speed">
<thead><tr><th scope="col">Attesters<br>per epoch</th><th scope="col">Proposer upload pattern</th><th scope="col">15 Mbps</th><th scope="col">25 Mbps</th><th scope="col">50 Mbps</th></tr></thead>
<tbody id="headlinebody">{view['headlinebody']}</tbody></table></div>
<p class="fine" id="headlinekey">{view['headlinekey']}</p>
<div class="verdict" id="verdict" aria-live="polite">{view['verdict']}</div>
<p class="fine" id="baseline">{view['baseline']}</p>
<p class="fine">The percentile describes paired Sepolia events. The model holds propagation fixed for each size and fit, so it cannot estimate how often PQ blocks will be late.</p>
<p class="fine"><a href="{EIP_7870}">EIP-7870</a> recommends <b>25 Mbps upload</b> for attesters and validators using MEV-Boost and <b>50 Mbps</b> for local block builders. We test 15 Mbps as a constrained uplink. Under <a href="{spec}gloas/validator.md#block-and-sidecar-proposal">Gloas</a>, the proposer still sends the consensus block when a builder supplies the payload. Actual proposer speeds are unknown.</p>
</header>
<section id="catchup">
<div class="kicker">8,192 attesters per epoch</div>
<h2>How long does the next block take after a miss?</h2>
<p>After one missed proposal, the next block can carry <b>256 fresh votes plus 256 older votes</b>. Restricting the older votes to the Core reduces the expected total from <b>512 to 448</b>. Both cases keep fresh Core and Orbit votes.</p>
<div class="line catch-controls">
<label class="pick">Proposer upload<select id="catchSpeed" aria-controls="afterMiss capacityGrid capacityTable">{''.join(f'<option value="{u}"{" selected" if u==25 else ""}>{u} Mbps</option>' for u in sorted(UPLOADS))}</select></label>
<label class="pick">Upload pattern<select id="catchPattern" aria-controls="afterMiss capacityGrid capacityTable">{''.join(f'<option value="{k}"{" selected" if k==2 else ""}>{k}×</option>' for k in MULTIPLIERS)}</select></label>
{signature_control('catch')}
</div>
<div class="tablewrap"><table id="afterMiss" aria-label="Time from slot start to import for 8,192 attesters before and after one missed block">
<thead><tr><th scope="col">Votes included</th><th scope="col" class="primary">Primary propagation fit</th><th scope="col" class="conservative">Conservative propagation fit</th></tr></thead>
<tbody id="catchBody">{view['catchBody']}</tbody></table></div>
<p class="take" id="catchResult" aria-live="polite">{view['catchResult']}</p>
<p class="fine" id="catchInputs">{view['catchInputs']}</p>
<p class="fine">The model reuses ordinary-slot timings after a miss. These estimates extrapolate beyond the observed block sizes. <a href="#settings" id="catchSettings">Change timing assumptions</a></p>
<details><summary>Which votes can the proposer include?</summary>
<p>The <a href="{ORBIT_SPEC}beacon-chain.md#L540-L541">draft split</a> gives 6,144 Core and 2,048 Orbit seats across 32 slots. An average slot has 192 Core votes and 64 Orbit votes. The mix varies by committee. Omitting 64 older signatures saves 118.4 KiB at 1,894 B or 137.5 KiB at 2,200 B.</p>
<p><a href="{ORBIT_PR}5993">Proposal #5993</a> keeps late Orbit votes eligible and recommends prioritizing late Core votes that earn the target flag. The <a href="#capacity">signature budget</a> determines how many can fit before 3 s. <a href="{ORBIT_PR}5991">#5991</a>, <a href="{ORBIT_PR}5992">#5992</a> and <a href="{ORBIT_PR}5994">#5994</a> exclude late Orbit votes. They differ on penalties and rewards for a missed inclusion slot, with the same modeled block size. All four are alternatives under discussion.</p>
<p>We assume all votes are available, no older backlog, at most 16 attestation groups and no signatures used for attester slashings. The <a href="{ORBIT_SPEC}beacon-chain.md#L492-L502">draft limit</a> is 1,024 signatures including attester slashings. At a hypothetical 16,384 seats, two full slots would use that entire budget.</p>
<p>Only the included signature count changes. We reuse ordinary-slot proposal and import observations because timing after a miss has not been measured separately. Extra state processing, vote availability and large-block spread remain uncertain.</p>
<p>Across the <a href="https://github.com/M1kuW1ll/pq-orbit-block-timing/blob/main/catchup_timings.csv">64 combinations at the default timing settings</a>, 17 fall below 3 s with all older votes and 20 with only older Core votes. The three crossings share one effective upload speed (25 Mbps at 2×, 50 at 4× or 100 at 8×), the primary propagation fit and 2,200 B signatures. These counts describe the settings tested and cannot estimate the network success rate.</p>
</details>
</section>
<section id="capacity">
<div class="kicker">Import deadline &nbsp; / &nbsp; 3 seconds</div>
<h2>How many signatures fit before 3 seconds?</h2>
<p>Each cell shows the maximum signature count under the <b>primary / conservative</b> propagation fits. A fresh slot needs <b>256</b> signatures at 8,192 seats and <b>512</b> at 16,384. One missed proposal doubles those counts if all votes are available.</p>
<p class="fine" id="capacityInputs">{view['capacityInputs']}</p>
<p class="fine">Choose a cell to see how many older votes fit. The upload speed is shared equally across 1, 2, 4 or 8 concurrent transfers.</p>
<div id="capacityGrid">{view['capacityGrid']}</div>
<div class="line catch-controls">
<label class="pick">Proposer upload<select id="capacitySpeed" aria-controls="afterMiss capacityGrid capacityTable">{''.join(f'<option value="{u}"{" selected" if u==25 else ""}>{u} Mbps</option>' for u in sorted(UPLOADS))}</select></label>
<label class="pick">Upload pattern<select id="capacityPattern" aria-controls="afterMiss capacityGrid capacityTable">{''.join(f'<option value="{k}"{" selected" if k==2 else ""}>{k}×</option>' for k in MULTIPLIERS)}</select></label>
{signature_control('capacity')}
</div>
<p id="capacitySetting" aria-live="polite">{view['capacitySetting']}</p>
<div class="tablewrap" tabindex="0" role="region" aria-label="Signature capacity details"><table id="capacityTable" aria-label="Maximum attestation signatures per block and remaining room after one fresh slot">
<thead><tr><th scope="col">Propagation fit</th><th scope="col">Signature</th><th scope="col">Max before<br>3 s</th><th scope="col">Spare after<br>256 fresh</th><th scope="col">Spare after<br>512 fresh</th><th scope="col">Max with<br>150 ms reserve</th></tr></thead>
<tbody id="capacityBody">{view['capacityBody']}</tbody></table></div>
<p class="fine">Spare positions can carry older votes. A shortfall means some fresh votes cannot fit. The last column uses 2.85 s as an illustrative target. The model cannot resolve a few milliseconds of margin.</p>
<p class="take" id="capacityExample" aria-live="polite">{view['capacityExample']}</p>
<p class="fine">The <a href="{ORBIT_SPEC}beacon-chain.md#L382-L386">PQ draft</a> uses 1,894 B per signature. We also test 2,200 B from the <a href="{PQ_ORBIT}">original proposal</a>. <a href="#settings" id="capacitySettings">Change timing assumptions</a> · <a href="https://github.com/M1kuW1ll/pq-orbit-block-timing/blob/main/signature_capacity.csv">64 default cases (CSV)</a></p>
<details><summary>How is the last signature counted?</summary>
<p>For fixed settings, every added signature increases every modeled slot time by the same amount. The ranked Sepolia observation therefore stays the same. We use the unrounded estimates for 256 and 512 signatures to recover the slope. We take the largest integer count strictly below the deadline, even when both times display as 3.00 s.</p>
<p>The <a href="{ORBIT_SPEC}beacon-chain.md#L492-L502">draft cap</a> limits signatures to 1,024 including attester slashings. We assume no slashing signatures and at most 16 groups of attestation data. These estimates extrapolate ordinary-block measurements. Extra processing after a missed slot, network variability and missing votes can change what a proposer actually includes.</p>
</details>
</section>
<section id="devnets">
<h2>Do the devnet gossip changes affect these times?</h2>
<p><b>We keep both propagation fits and all four upload patterns.</b> The <a href="{DEVNETS}">devnet comparison</a> changes how nodes share aggregate proofs. Devnet 2 used GossipSub, devnet 3 used WOOF over Waggle, and devnet 4 tests Waggle with announce and pull (WAP).</p>
<p>The <a href="{ORBIT_SPEC}p2p-interface.md#L48-L66">PQ-Orbit draft</a> drops the aggregate-proof topic. Nodes receive individual votes on one subnet. The proposer includes their signatures in a <a href="{ORBIT_SPEC}p2p-interface.md#L198-L225">consensus block sent over GossipSub</a>. A faster proof transfer gives us no measured reduction in block upload time or spread.</p>
<details><summary>What would justify changing the model?</summary>
<p><a href="https://github.com/ethpandaops/pq-devnets/pull/98">WAP telemetry</a> tracks proof requests and suppression. An announcement to several peers does not mean the proposer sends that many full blocks. Vote traffic can still compete for bandwidth and affect which votes arrive before proposal.</p>
<p>A <a href="https://github.com/Nashatyrev/jvm-libp2p/blob/waggle-proof-broadcast-vs-gossip/pq-gasper-concat-signatures.md">separate simulation</a> split the block itself into pieces. Peers could relay pieces before receiving the whole block, overlapping upload and spread. To model that design we would measure publication, first complete receipt, 90% complete receipt and import across repeated slots at each proposer speed, with ordinary and catch-up blocks measured separately.</p>
</details>
</section>
<section aria-label="Estimated total time">
<div class="line"><h2 id="detailtitle">{view['detailtitle']}</h2><a href="#settings" id="settingslink">Change assumptions</a></div>
<div class="multibar">{pattern_controls()}<a href="#conclusion">Compare all three speeds</a></div>
<p class="fine">The headline and conclusion share a signature-size filter. This table always shows both sizes for comparison. Select upload patterns for the two detailed tables. <a href="#upload">How many copies fit?</a></p>
<div class="tablewrap"><table id="times">
<thead><tr><th rowspan="2" scope="col">Attesters<br>per epoch</th><th rowspan="2" scope="col">Proposer upload pattern</th>
<th colspan="2" scope="colgroup" class="primary">Primary propagation fit</th><th colspan="2" scope="colgroup" class="conservative">Conservative propagation fit</th></tr>
<tr><th scope="col">1,894 B</th><th scope="col">2,200 B</th><th scope="col">1,894 B</th><th scope="col">2,200 B</th></tr></thead>
<tbody id="timesbody">{view['timesbody']}</tbody></table></div>
<div class="key"><span>Propagation fits from <a href="{notebook}">Toni Wahrstätter’s block-propagation analysis</a>.</span><span class="edge">At the deadline</span><span class="overkey">Over 3 s</span></div>
<p class="fine">A time that rounds to 3.00 s is shown as at the deadline. The timing assumptions cannot resolve a few milliseconds of margin.</p>
<p class="fine"><b>Signature size.</b> The <a href="{spec}_features/pq/beacon-chain.md#xmss">PQ draft specification</a> sets each leanXMSS signature at <b>1,894 B</b>. The <a href="{PQ_ORBIT}">original PQ-Orbit post</a> estimates about 2.2 KB, which we model as <b>2,200 B</b>.</p>
<p class="take" id="take">{view['take']}</p>
<p class="inputs" id="inputs">{view['inputs']}</p>
<details class="settings" id="settings"><summary>Change the timing assumptions</summary>
<form id="form"><label>Proposer upload<select name="up" id="detailSpeed">{''.join(f'<option value="{speed}"{" selected" if speed==25 else ""}>{label}</option>' for speed,label in UPLOAD_OPTIONS)}</select></label>
<label>Extra signing time<select name="sign"><option value="{median}">58.9 ms · median proxy</option><option value="{high}">234.1 ms · p95 proxy</option><option value="0">0 ms · no increment</option></select></label>
<label>Verification per vote<select name="verify"><option value="43">43 µs</option><option value="26">26 µs</option><option value="0">0 µs · cached</option></select></label>
<label>Sepolia timing percentile<select name="percent"><option value="95">95th</option><option value="90">90th</option><option value="99">99th</option></select></label></form>
<button id="reset" type="button">Reset timing settings</button>
<p class="fine">Upload speed controls the two detailed tables, the missed-block comparison and the signature budget. The headline and conclusion compare 15, 25 and 50 Mbps. Signing, verification and percentile settings also update the copy limits, which are independent of the selected upload pattern.</p></details>
</section>
<section id="breakdown">
<div class="line"><h2>Where the time goes</h2><label class="pick">Signature size <select id="bytes"><option value="1894">1,894 B</option><option value="2200">2,200 B</option></select></label></div>
<p>We pair the first gossip report and the import gap on each of 45,986 Sepolia Gloas blocks. The import gap uses a median of 17 reporters per block. The two typical propagation estimates come from a separate mainnet sample of roughly 125 sentries. The 90% coverage benchmark applies separately to each panel. Ethereum checks timeliness locally at each node.</p>
<div class="tablewrap"><table id="parts"><thead id="partshead">{view['partshead']}</thead>
<tbody id="partsbody">{view['partsbody']}</tbody></table></div>
<p class="fine">Use one of the two spread rows in each total. Any margin must cover unmeasured extra decoding, hashing and vote processing. Only incremental signature checks are budgeted explicitly on import. Negative values show a missed deadline.</p>
<p class="fine" id="ref">{view['ref']}</p>
<p class="fine">The proposer signs before publication. The attester signs after selecting its head, outside this 3 s calculation. The current execution payload and blobs travel separately. Previous-slot execution and data availability are assumed complete.</p>
</section>
<section id="measurement">
<h2>How we estimate each component</h2>
<dl>
<dt>First gossip and import gap <span>Measured</span></dt>
<dd>We matched 792,122 pairs of <a href="{events}">Beacon API events</a> on Sepolia from 4–10 December. First gossip is the earliest report after gossip validation. The import gap is the time between 90% gossip coverage and 90% block-event coverage on the same reporters. Their respective medians were 195 ms and 51 ms. The events include reporting delay.</dd>
<dt>Proposer signing <span>Benchmark proxy</span></dt>
<dd>We timed 256 prepared-key signatures on an Apple M4 Pro. The median was 58.9 ms and the p95 was 234.1 ms. The code produced 2,404-byte signatures, so these values are illustrative allowances for extra proposer work. The existing Sepolia proposal time is already in first gossip.</dd>
<dt>Proposer upload <span>Calculated</span></dt>
<dd>For ordinary blocks we divide the attester count per epoch by 32 and round up. The <a href="#catchup">missed-block comparison</a> also includes eligible older votes. We add 32 KiB of other data, subtract the observed Sepolia block size and divide the extra bits by the proposer’s upload speed. Equal sharing between simultaneous transfers multiplies that time. <a href="#upload">See how much sharing fits within 3 s.</a></dd>
<dt>Propagation after first gossip <span>Extrapolated</span></dt>
<dd>Both propagation fits come from <a href="{notebook}">Toni’s Local block analysis</a>. They fit the median time within each size group from first gossip to 90% gossip coverage. The spread stays fixed across Sepolia slots for each scenario. The primary propagation fit gives larger block-size groups more weight. The conservative propagation fit also gives more weight to groups with more observations. It yields longer times at the sizes shown here. For compressed size S in KiB, the estimates are <b>537.53 + 0.59877 × S</b> and <b>216.53 + 1.96198 × S</b> milliseconds, respectively. Each replaces the small block’s observed spread.</dd>
<dt>Signature verification <span>Calculated from benchmarks</span></dt>
<dd>We allow one serial check per included vote at the high end of the <a href="{check_source}">published 26–43 µs range</a>. At 43 µs, 512 checks take 22.0 ms. Our separate benchmark with 2,404-byte signatures took 10.56 ms at p95 for 512 checks. Reusing verified votes can reduce this cost.</dd>
</dl>
<div class="note"><b>How much evidence supports these estimates?</b> Only five Local observations in Toni’s notebook exceeded 500 KiB. Across 30 days of Sepolia, the largest observed block was just 3.31 KiB. The ranges describe the selected assumptions, with no statistical guarantee for future PQ blocks. They cover observers that reported gossip, which can exclude slow or offline nodes.</div>
</section>
<section id="upload">
<h2>How many copies fit before the 3 s deadline?</h2>
<p>One copy means the time to send the extra block bytes once at full upload speed. Each cell gives the approximate limit for <b>1,894 B / 2,200 B</b> signatures, in that order. Higher limits leave more room for simultaneous transfers.</p>
<div class="tablewrap"><table id="copylimits" aria-label="Effective copies at the 3 second deadline by proposer upload speed">
<thead><tr><th scope="col">Attesters<br>per epoch</th><th scope="col">Propagation<br>fit</th><th scope="col">15 Mbps</th><th scope="col">25 Mbps</th><th scope="col">50 Mbps</th></tr></thead>
<tbody id="copybody">{view['copybody']}</tbody></table></div>
<p class="fine">The upload multiplier must stay below the threshold for import to finish before 3 s. “None” means the other steps already use 3 s. “&lt;1×” means less than one full copy fits. A single value applies to both sizes. Each threshold measures delay in units of one upload. Actual peer counts can differ.</p>
<p class="take" id="copyexample">{view['copyexample']}</p>
<details><summary>What the upload patterns mean and how we calculate the limits</summary>
<dl>
<dt>What counts as one copy? <span>Upload scenarios</span></dt>
<dd><b>1×</b> is the minimum transfer time for a full block when the proposer is the sole source. A proposer can prioritize one peer, or distribute distinct pieces once and let peers exchange them. Reassembly and extra relay hops can take additional time.</dd>
<dd><b>2× and 4×</b> model the proposer sending the same bytes to two or four peers concurrently at equal rates. Each transfer gets half or a quarter of the uplink until the first full copy arrives. These illustrate possible schedules.</dd>
<dd><b>8×</b> assumes the proposer sends eight complete copies in parallel at equal rates. The <a href="{spec}phase0/p2p-interface.md#L524-L526">pinned Gossipsub mesh target is eight</a>. The target alone cannot tell us when the first peer finishes. Prioritizing one transfer can shorten that delay even with eight recipients. <a href="https://github.com/libp2p/specs/blob/master/pubsub/gossipsub/gossipsub-v1.1.md#flood-publishing">Flood publishing</a> can reach more peers. Where supported, <a href="https://github.com/libp2p/specs/blob/master/pubsub/gossipsub/gossipsub-v1.2.md#idontwant-message">IDONTWANT</a> can suppress pending duplicate messages. It acts on message IDs, so pieces must be separate messages for piece-level suppression.</dd>
<dt>How we calculate the copy limit <span>Derived</span></dt>
<dd>At 25 Mbps, each extra 100 KiB takes 32.8 ms to send once. If four peers share the uplink equally, the same increase adds about 131 ms before the first peer finishes.</dd>
<dd>For each observed slot, subtract first gossip, the import gap, typical spread, extra proposer signing and vote checks from 3,000 ms. Divide the time left by the upload time for one extra copy. At p95 we take the 43,687th largest of 45,986 limits. This calculation also covers fractional multipliers and values above 8×. It holds the subsequent spread fixed even though a different relay design could change it.</dd>
</dl></details>
</section>
<details><summary>Bandwidth and storage for ordinary slots</summary>
<p>At 1,894 bytes, doubling the attesting set adds 473.5 KiB per ordinary block, 0.671 Mbps in average unique consensus messages and 1.27 TB per year in raw vote signatures.</p>
{cost_table}
<p class="fine">Bandwidth counts one copy per message over a 12 s slot. The timing multiplier leaves unique bytes and storage unchanged. PTC means payload timeliness committee. Actual network traffic adds duplicates and protocol overhead. Storage assumes every vote is included once and retained.</p>
</details>
<section class="conclusion" id="conclusion">
<div id="conclusionlabel" class="kicker">{view['conclusionlabel']}</div>
<h2>Which attester counts fit within 3 seconds?</h2>
{summary_controls('conclusion')}
<p id="decision">{view['decision']}</p>
<p id="primarydecision">{view['primarydecision']}</p>
<p id="catchConclusion">{view['catchConclusion']}</p>
<p id="capacityConclusion">{view['capacityConclusion']}</p>
<div class="tablewrap"><table id="comparison" aria-label="Time to import by propagation fit and proposer upload speed">
<thead><tr><th rowspan="2" scope="col">Attesters<br>per epoch</th><th rowspan="2" scope="col">Proposer upload pattern</th>
<th colspan="3" scope="colgroup" class="primary">Primary propagation fit</th><th colspan="3" scope="colgroup" class="conservative">Conservative propagation fit</th></tr>
<tr>{''.join(f'<th scope="col">{u} Mbps</th>' for u in [15,25,50]*2)}</tr></thead>
<tbody id="comparisonbody">{view['comparisonbody']}</tbody></table></div>
<p class="fine" id="comparisonkey">{view['comparisonkey']}</p>
<p>We give the conservative propagation fit more weight for planning. Both propagation fits extrapolate at 16,384 and some processing costs remain unmeasured. The steeper slope tests sensitivity to slower propagation. It provides no statistical upper bound.</p>
<p class="fine" id="conclusioninputs">{view['conclusioninputs']}</p>
<p class="fine">The share of reporting observers that see a block cannot establish the share of attesting stake that imported it in time.</p>
</section>
<footer><a href="#headline">Back to timing results</a><a href="{spec}gloas/fork-choice.md#modified-record_block_timeliness">3 s rule in the Gloas specification</a></footer>
</main><script type="application/json" id="timingData">{payload}</script><script>{script}</script></body></html>'''
    (ROOT/'index.html').write_text(page)
    return len(page.encode())
