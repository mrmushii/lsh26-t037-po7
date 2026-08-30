import json,sys
from decimal import Decimal
from engine import reconcile
from patterns import to_decimal
d=json.load(open('../data/P07_reconciliation_public.json'))
tm=tr=tup=tus=0
print(f"{'case':7} {'fee%':6} {'off':5} {'match':6} {'review':7} {'unP':4} {'unS':4} {'cov%':6}")
for c in d['cases']:
    r=reconcile(c)
    p=r['pattern']
    n=len(c['pos'])
    cov=100*(len(r['matched'])+len(r['review']))/n
    print(f"{r['case_id']:7} {p.fee_pct:6.2f} {p.offset_hours:5.1f} {len(r['matched']):6} {len(r['review']):7} "
          f"{len(r['unmatched_pos']):4} {len(r['unmatched_stl']):4} {cov:6.1f}")
    tm+=len(r['matched']); tr+=len(r['review']); tup+=len(r['unmatched_pos']); tus+=len(r['unmatched_stl'])
print(f"\nTOTAL matched={tm} review={tr} unmatchedPOS={tup} unmatchedSTL={tus}")
