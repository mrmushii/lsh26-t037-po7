import json
from decimal import Decimal
from engine import reconcile
from patterns import find_anchors, to_decimal, settle
from provenance import trace_pair, trace_unmatched
d=json.load(open('../data/P07_reconciliation_public.json'))

def bar(t): print("\n"+"="*74+f"\n{t}\n"+"="*74)

c=d['cases'][7]; r=reconcile(c)
pb={x['id']:x for x in c['pos']}; sb={x['id']:x for x in c['settlement']}
anch=find_anchors(c['pos'],c['settlement'])

bar("A. CORRUPTED REFERENCE  (collapsed view — what the UI shows on click)")
tgt=[x for x in r['review'] if x.ref_digit_distance==1][0]
t=trace_pair(tgt,pb,sb,r['pattern'],anch,expand_anchors=0)
print(t.render()); print(f"\n>>> unexplained: BDT {t.unexplained():,.2f}")

bar("B. AMOUNT ANOMALY  (fee does not explain the gap)")
found=None
for cc in d['cases']:
    rr=reconcile(cc); pbb={x['id']:x for x in cc['pos']}; sbb={x['id']:x for x in cc['settlement']}
    for m in rr['matched']+rr['review']:
        if abs(m.fee_residual)>Decimal('0.02'):
            found=(cc,rr,pbb,sbb,m); break
    if found: break
cc,rr,pbb,sbb,m=found
t2=trace_pair(m,pbb,sbb,rr['pattern'],find_anchors(cc['pos'],cc['settlement']),expand_anchors=0)
# print only the money branch
for depth,n in t2.walk():
    if n.kind in ('variance','dead_end','root','pattern') and depth>=1:
        print("  "*(depth-1)+f"{n.title}"+(f"  ৳{n.amount:,.2f}" if n.amount is not None else ""))
        for k,v in n.evidence.items(): print("  "*(depth-1)+f"   · {k}: {v}")
print(f"\n>>> unexplained: BDT {t2.unexplained():,.2f}   (case {cc['case_id']})")

bar("C. ONE-SIDED RECORD  (no counterpart anywhere)")
u=rr['unmatched_pos'][0]
t3=trace_unmatched(u,"POS",rr['pattern'],rr['candidates'].get(u['id']))
print(t3.render()); print(f"\n>>> unexplained: BDT {t3.unexplained():,.2f}")
