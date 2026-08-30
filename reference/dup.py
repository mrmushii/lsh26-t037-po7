import json
from collections import defaultdict
from engine import reconcile
from normalize import parse_reference
d=json.load(open('../data/P07_reconciliation_public.json'))
tot=caught=0
for c in d['cases'][:6]:
    r=reconcile(c)
    bp=defaultdict(list); 
    for x in c['pos']: bp[parse_reference(x['reference']).exact].append(x['id'])
    for x in c['settlement']: bp[parse_reference(x['reference']).exact].append(x['id'])
    dups=[ids for ids in bp.values() if len(ids)>2 or (len(ids)>1 and all(i.startswith('POS') for i in ids)) or (len(ids)>1 and all(i.startswith('STL') for i in ids))]
    rev={x.pos_id for x in r['review']}|{x.stl_id for x in r['review']}
    unm={x['id'] for x in r['unmatched_pos']}|{x['id'] for x in r['unmatched_stl']}
    mt={x.pos_id for x in r['matched']}|{x.stl_id for x in r['matched']}
    print(c['case_id'])
    for ids in dups:
        st=[('MATCH' if i in mt else 'REVIEW' if i in rev else 'UNMATCHED' if i in unm else '?') for i in ids]
        print('   ',ids,'->',st)
        tot+=1
        if 'REVIEW' in st or 'UNMATCHED' in st: caught+=1
print(f"\nduplicate clusters inspected={tot}, surfaced to human (not silently matched)={caught}")
