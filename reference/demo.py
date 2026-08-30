import json
from engine import reconcile
from summary import build_state
d=json.load(open('../data/P07_reconciliation_public.json'))
c=d['cases'][0]; r=reconcile(c); st=build_state(c,r)
def show(tag):
    m,rv,u1,u2=st.panels()
    print(f"{tag:22} matched={m.count:3} (৳{m.pos_total:>9,.2f}) | review={rv.count:2} (৳{rv.pos_total:>8,.2f}) | unP={u1.count:2} (৳{u1.pos_total:>8,.2f}) | unS={u2.count:2} (৳{u2.stl_total:>8,.2f})")
print(st.pattern.describe(),'\n')
show('initial')
p=st.pending()[0]
print(f"\n  reviewing {p.pos_id} -> {p.stl_id}  score={p.score}")
for x in p.reasons: print('    -',x)
st.accept(p.pos_id,p.stl_id); show('after ACCEPT')
q=st.pending()[0]; st.reject(q.pos_id); show('after REJECT')
up,us=st.unmatched()
st.manual_pair(up[0]['id'],us[0]['id']); show('after MANUAL PAIR')
st.undo(); show('after UNDO')
print()
eod=st.end_of_day()
for k,v in eod.items(): print(f"  {k:26} {v}")
