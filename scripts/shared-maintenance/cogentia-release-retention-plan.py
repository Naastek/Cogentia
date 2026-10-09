#!/usr/bin/env python3
"""Read-only planner; called under both backup and deployment locks."""
import json, pathlib, re, hashlib, subprocess, os, sys, stat
ROOT=pathlib.Path('/opt/cogentia/current/.cogentia-releases/cogentia-staging')
def plain(p,directory=False):
 s=p.lstat()
 if not (stat.S_ISDIR(s.st_mode) if directory else stat.S_ISREG(s.st_mode) and s.st_nlink==1):raise RuntimeError('Unsafe path: '+str(p))
 return s
def select(items,protected,pins):
 valid=[x for x in items if x['valid']]
 if len(valid)<4:raise RuntimeError('Fewer than four verified release backups')
 keep={x['id'] for x in valid[:4]}|set(pins)
 return [x for x in items if x['valid'] and x['id'] not in keep and not x['special'] and not (set(x['shas'])&protected)]
def main():
 for p in [ROOT,*ROOT.parents]:plain(p,True)
 latest=json.loads((ROOT/'latest.json').read_text())
 if latest.get('status')!='runtime-verified':raise RuntimeError('Latest release not verified')
 protected={latest[s][k]['sha'] for s in ['expected','previous'] for k in ['frontend','backend']}
 if any(not re.fullmatch('[a-f0-9]{40}',s) for s in protected):raise RuntimeError('Unknown runtime SHA')
 pins={}
 if (ROOT/'retention-pins.json').exists():pins=json.loads((ROOT/'retention-pins.json').read_text())
 items=[]
 for d in sorted(ROOT.iterdir(),reverse=True):
  if not re.fullmatch(r'\d{13}-[a-f0-9]{12}',d.name):continue
  plain(d,True)
  b=d/'backup'
  if not b.exists():continue
  plain(b,True); plain(d/'release.json');r=json.loads((d/'release.json').read_text())
  for p in sorted(b.iterdir()):
   if not re.fullmatch(r'cogentia-\d{8}-\d{6}\.dump',p.name):raise RuntimeError('Unknown backup entry '+str(p))
   plain(p);h=hashlib.sha256()
   with p.open('rb') as f:
    if f.read(5)!=b'PGDMP':raise RuntimeError('Invalid backup header')
    f.seek(0)
    for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
   if r.get('backup',{}).get('path')!=str(p) or r['backup'].get('sha256')!=h.hexdigest():raise RuntimeError('Backup checksum mismatch '+str(p))
   shas=[r.get(s,{}).get(k,{}).get('sha') for s in ['expected','previous'] for k in ['frontend','backend']]
   items.append({'id':d.name,'path':str(p),'valid':r.get('status')=='runtime-verified' and r.get('format')==1,'special':bool(r.get('bootstrap') or r.get('recoveryOf')),'shas':shas})
 candidates=select(items,protected,pins); deletes={x['path'] for x in candidates}
 for x in items:
  if x['path'] not in deletes:
   with open(x['path'],'rb') as f:subprocess.run(['docker','exec','-i','cogentia-staging-postgres-1','pg_restore','--list'],stdin=f,stdout=subprocess.DEVNULL,check=True)
 for x in candidates:print(x['path'])
if __name__=='__main__':main()
