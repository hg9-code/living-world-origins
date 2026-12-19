import gzip,json,statistics as st,sys
def L(n): return json.load(gzip.open(f'browser-{n}.json.gz'))['results']
sets={'OPT.2':[r for r in L('opt2')], 'OPT.2R':[r for r in L('opt2r') if r['warmup']=='default'],
      'OPT.2R warm off':[r for r in L('opt2r') if r['warmup']=='off'], 'OPT.2R P3 off':L('nop3'),
      'OPT.2 w0':L('opt2-w0'),'OPT.2R w0':L('opt2r-w0')}
med=lambda v:(round(st.median(v),2) if v else None)
def rng(v): return f"{med(v)} [{round(min(v),2)}–{round(max(v),2)}]" if v else '-'
errs=sum(len(r['errors']) for s in sets.values() for r in s); print('runs',sum(len(s) for s in sets.values()),'errors',errs)
scen=sorted({(r['world'],r['radius'],r['quality']) for s in sets.values() for r in s})
for sc in scen:
  print('==',sc)
  for name,rs in sets.items():
    rs=[r for r in rs if (r['world'],r['radius'],r['quality'])==sc]
    if not rs: continue
    ff=[r['startup'].get('firstFrameMs') for r in rs if r['startup'].get('firstFrameMs')]
    slt=[sum(d for _,d in r['startup'].get('longtasks',[])) for r in rs]
    wu=[r['startup']['warmup']['ms'] for r in rs if r['startup'].get('warmup') and 'ms' in r['startup']['warmup']]
    wb=[r['startup']['warmup']['blockingMs'] for r in rs if r['startup'].get('warmup') and 'ms' in r['startup']['warmup']]
    line=[name,'n',len(rs),'ready',rng([r['readyS'] for r in rs]),'firstFrame',rng(ff) if ff else '-','startupLT',rng(slt),'warm',rng(wu) if wu else '-','warmBlock',rng(wb) if wb else '-']
    print(' ',*line)
    for v in ['regional','ground','groundRevisit']:
      vs=[r['views'][v] for r in rs]
      g=lambda k:[x[k] for x in vs if x.get(k) is not None]
      lt=[x['longtasks']['totalMs'] for x in vs]; ltm=[x['longtasks']['max'] or 0 for x in vs]
      sel=[x['profile']['stages'].get('frame.select',{}).get('max') or 0 for x in vs]
      fi=[x['profile']['stages'].get('frame.interval',{}).get('median') or 0 for x in vs]
      fi95=[x['profile']['stages'].get('frame.interval',{}).get('p95') or 0 for x in vs]
      np=[x['profile']['counters'].get('frame.newPrograms',0) for x in vs]
      heap=[x['heapMB'] for x in vs]; wh=[sum(h for h in x.get('workerHeapMB',[]) if isinstance(h,(int,float))) for x in vs]
      live=[x['profile']['liveBytes']/1e6 for x in vs]
      print('   ',v,'terrain',rng(g('convergedAtS')),'complete',rng(g('completeAtS')),'selMax',rng(sel),'frameP50',med(fi),'p95',med(fi95),'LTtotal',rng(lt),'LTmax',med(ltm),'newProg',sum(np),'heap',med(heap),'wHeap',med(wh),'liveMB',med(live),'inst',med([x['terrain']['instances'] for x in vs]))
