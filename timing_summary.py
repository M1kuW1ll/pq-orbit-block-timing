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
PERCENTILES = [95,90,99]
MULTIPLIERS = [1,2,4,8]
K_NAMES = {1:'One copy first', 2:'Two equal uploads', 4:'Four equal uploads', 8:'Eight equal uploads at the mesh target'}
def pattern_controls():
    choices=''.join(f'<label title="{K_NAMES[k]}"><input type="checkbox" name="k" value="{k}" checked> {k}×</label>' for k in MULTIPLIERS)
    return f'<fieldset class="patterns" id="patterns"><legend>Proposer upload pattern</legend>{choices}</fieldset>'

def summary_controls(section):
    expand_id, size_id, table = ('expand','headlineSize','headline') if section=='headline' else ('expandConclusion','conclusionSize','comparison')
    return f"""<div class="line summary-controls">
<label class="pick">Signature size <select id="{size_id}" aria-controls="headline comparison verdict decision primarydecision">
<option value="both">Both sizes</option><option value="1894">1,894 B</option><option value="2200">2,200 B</option></select></label>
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
    rows = []
    for k in MULTIPLIERS:
        for u in UPLOADS:
            ordered = sorted(panel, key=lambda r:r['first_ms']+r['rank_gap_ms']-8*k*r['size_bytes']/(1000*u))
            for p in PERCENTILES:
                ref = ordered[math.ceil(len(panel)*p/100)-1]
                for n in SEATS:
                    q = math.ceil(n/32)
                    for fit,sig in VARIANTS:
                        kib = 32 + q*sig/1024
                        transfer = k*8*(kib*1024-ref['size_bytes'])/(1000*u)
                        co = result['fits'][f'{fit}_weighted/Local/p90']
                        spread = co['intercept_ms']+kib*co['ms_per_kib']
                        base = ref['first_ms']+ref['rank_gap_ms']+transfer+spread
                        rows.append(dict(attesters=n, signatures=q, signature_bytes=sig, fit=fit,
                            upload_mbps=u, kappa=k, block_pct=p, block_kib=kib, reference_slot=ref['slot'],
                            sample_bytes=ref['size_bytes'], first_ms=ref['first_ms'], import_gap_ms=ref['rank_gap_ms'],
                            extra_transfer_ms=transfer, spread_ms=spread, subtotal_ms=base))
    return rows

def summary(result, cost_table, notebook, events, check_source, spec):
    data = build_timings(result)
    signing = result['crypto']['prepared_key_signing_ms']
    median, high = signing['p50_ms'], signing['p95_ms']
    def total(r,x=median,v=43):return r['subtotal_ms']+x+r['signatures']*v/1000
    with (ROOT/'timing_components.csv').open('w',newline='') as f:
        rows = [dict(**r,signing_allowance_ms=x,verify_us=v,verification_ms=v*r['signatures']/1000,
            total_ms=total(r,x,v),before_3000ms=total(r,x,v)<3000)
            for r in data for x in [median,high,0] for v in [43,26,0]]
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows({**row, 'fit': FIT_NAMES[row['fit']]} for row in rows)
    limits=copy_limits(data,[median,high,0])
    payload=json.dumps(dict(rows=data,limits=limits),separators=(',',':'))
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
<p class="byline">By <strong>Fei Wu</strong> &nbsp;·&nbsp; <time datetime="2026-12-11">11 December 2026</time></p>
<p class="lead">Can a node import the consensus block within 3 seconds of slot start?</p>
<p>Each estimate includes proposal, propagation and validation. The proposer’s uplink serves one transfer at <b>1×</b> or splits equally across two, four or eight simultaneous transfers at <b>2×</b>, <b>4×</b> or <b>8×</b>.</p>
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
<form id="form"><label>Proposer upload<select name="up">{''.join(f'<option value="{speed}"{" selected" if speed==25 else ""}>{label}</option>' for speed,label in UPLOAD_OPTIONS)}</select></label>
<label>Extra signing time<select name="sign"><option value="{median}">58.9 ms · median proxy</option><option value="{high}">234.1 ms · p95 proxy</option><option value="0">0 ms · no increment</option></select></label>
<label>Verification per vote<select name="verify"><option value="43">43 µs</option><option value="26">26 µs</option><option value="0">0 µs · cached</option></select></label>
<label>Sepolia timing percentile<select name="percent"><option value="95">95th</option><option value="90">90th</option><option value="99">99th</option></select></label></form>
<button id="reset" type="button">Reset timing settings</button>
<p class="fine">Upload speed controls the two detailed tables. The headline and conclusion compare 15, 25 and 50 Mbps. Signing, verification and percentile settings also update the copy limits, which are independent of the selected upload pattern.</p></details>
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
<dd>We assume one slot of earlier votes. We divide the attester count per epoch by 32 and round up to get signatures per block, then add 32 KiB of other data. We subtract the observed Sepolia block size and divide the extra bits by the proposer’s upload speed. Equal sharing between simultaneous transfers multiplies that time. <a href="#upload">See how much sharing fits within 3 s.</a></dd>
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
<details><summary>Bandwidth, storage and missed slots</summary>
<p>At 1,894 bytes, doubling the attesting set adds 473.5 KiB per ordinary block, 0.671 Mbps in average unique consensus messages and 1.27 TB per year in raw vote signatures.</p>
{cost_table}
<p class="fine">Bandwidth counts one copy per message over a 12 s slot. The timing multiplier leaves unique bytes and storage unchanged. PTC means payload timeliness committee. Actual network traffic adds duplicates and protocol overhead. Storage assumes every vote is included once and retained.</p>
<p>After one missed slot, an 8k block can carry 512 votes, the same volume as an ordinary 16k block. At 16k, two slots of votes can fill the 1,024-signature limit. These larger catch-up blocks are outside the ordinary ranges above.</p></details>
<section class="conclusion" id="conclusion">
<div id="conclusionlabel" class="kicker">{view['conclusionlabel']}</div>
<h2>Which attester counts fit within 3 seconds?</h2>
{summary_controls('conclusion')}
<p id="decision">{view['decision']}</p>
<p id="primarydecision">{view['primarydecision']}</p>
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
