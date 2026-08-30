import json
from collections import Counter
from engine import reconcile
d=json.load(open('../data/P07_reconciliation_public.json'))
mq=Counter(); rq=Counter(); bad=[]
for c in d['cases']:
    r=reconcile(c)
    for m in r['matched']:
        exact_amt = m.signals.amount>=0.999
        exact_t   = m.signals.time>=0.999
        mq[(m.ref_digit_distance, exact_amt, exact_t)] += 1
        if not(exact_amt and exact_t): bad.append((r['case_id'],m))
    for m in r['review']:
        rq[m.ref_digit_distance]+=1
print("CONFIDENT MATCHES  (ref_digit_distance, amount_exact, time_exact) -> count")
for k,v in sorted(mq.items(), key=lambda x:-x[1]): print("  ",k,"->",v)
print("\nREVIEW TIER by ref_digit_distance:", dict(rq))
print("\nConfident matches NOT exact on both amount+time:", len(bad))
for cid,m in bad[:6]:
    print(f"  {cid} {m.pos_id}->{m.stl_id} score={m.score} amt={m.signals.amount:.3f} t={m.signals.time:.3f} dd={m.ref_digit_distance}")
