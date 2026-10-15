// Read-only, bounded, local synthetic query shapes; not an application/API benchmark.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
const args=process.argv.slice(2),arg=k=>args[args.indexOf(k)+1];
if(!args.includes('--run-synthetic')||!args.includes('--output')||!args.includes('--pg-module'))throw new Error('EXPLICIT_ARGUMENTS_REQUIRED');
const name='cogentia-structural-pg-01a0f29a';
const info=JSON.parse(execFileSync('docker',['inspect',name],{encoding:'utf8'}))[0];assert.equal(info.Config.Labels.task,'structural-prototypes-01a0f29a');
const binding=info.NetworkSettings.Ports['5432/tcp'][0];assert.equal(binding.HostIp,'127.0.0.1');
const {Client}=(await import(pathToFileURL(arg('--pg-module')))).default;
const db=new Client({host:'127.0.0.1',port:+binding.HostPort,user:'synthetic',password:'Synthetic-Only-Storage-2026',database:'cogentia-local',statement_timeout:5000});
await db.connect();await db.query('SET default_transaction_read_only=on');
const start=performance.now(),cases=[];
const parse=v=>typeof v==='string'?JSON.parse(v):v;
const stats=values=>{const a=[...values].sort((a,b)=>a-b);return{n:a.length,p50:(a[9]+a[10])/2,p95:a[18],max:a.at(-1),samples:values}};
const extract=row=>{const{sourceRef,...metadata}=row.data_json;return{id:row.id,data_json:{...metadata,sourceValues:parse(row.source_json).sourceValues}}};
const search=rows=>rows.filter(r=>Object.values(r.data_json.sourceValues??{}).some(v=>String(v??'').toLowerCase().includes('合成值-1-'))).map(r=>r.id);
try{
 for(const type of ['text','jsonb'])for(const batch of ['batch-0','batch-10'])for(const shape of ['full500','page50_after500','rawSearch500','hot500']){
  const base=`legacy_${type}`,ref=`reference_${type}`;
  const fullBase=async()=>(await db.query(`SELECT id,data_json FROM ${base}.business_lines WHERE batch_id=$1 ORDER BY id`,[batch])).rows;
  const fullRef=async()=>(await db.query(`SELECT l.id,(l.data_json-'sourceRef')||jsonb_build_object('sourceValues',s.source_json::jsonb->'sourceValues') data_json FROM ${ref}.business_lines l JOIN ${ref}.source_rows s ON s.batch_id=l.batch_id AND s.row_no=l.source_index WHERE l.batch_id=$1 ORDER BY l.id`,[batch])).rows;
  const pageRef=async()=>{
   const metadata=(await db.query(`SELECT id,data_json FROM ${ref}.business_lines WHERE batch_id=$1 ORDER BY id`,[batch])).rows;
   const sources=(await db.query(`SELECT l.id,s.source_json FROM ${ref}.business_lines l JOIN ${ref}.source_rows s ON s.batch_id=l.batch_id AND s.row_no=l.source_index WHERE l.id=ANY($1::integer[])`,[metadata.slice(0,50).map(r=>r.id)])).rows;
   const byId=new Map(sources.map(r=>[r.id,r.source_json]));
   return metadata.slice(0,50).map(r=>extract({...r,source_json:byId.get(r.id)}));
  };
  const hot=async schema=>(await db.query(`SELECT id,jsonb_build_object('sourceIndex',data_json->'sourceIndex','rowNo',data_json->'rowNo','quantity',data_json->'quantity') data_json FROM ${schema}.business_lines WHERE batch_id=$1 ORDER BY id`,[batch])).rows;
  const baseFn=shape==='hot500'?()=>hot(base):shape==='page50_after500'?async()=>(await fullBase()).slice(0,50):shape==='rawSearch500'?async()=>search(await fullBase()):fullBase;
  const refFn=shape==='hot500'?()=>hot(ref):shape==='page50_after500'?pageRef:shape==='rawSearch500'?async()=>search(await fullRef()):fullRef;
  const a=[],b=[];let rows;
  for(let i=-2;i<20;i++){
   if(performance.now()-start>110000)throw new Error('TIME_BUDGET');
   let left,right;
   for(const which of i%2===0?['base','ref']:['ref','base']){
    const t=performance.now(),data=await(which==='base'?baseFn():refFn());
    if(i>=0)(which==='base'?a:b).push(performance.now()-t);
    if(which==='base')left=data;else right=data;
   }
   assert.deepEqual(right,left);rows=left.length;
  }
  cases.push({type,batch,shape,rows,baseline:stats(a),reference:stats(b)});
 }
 await writeFile(arg('--output'),JSON.stringify({scope:'read-only-synthetic-client-query-shapes-not-http',status:'passed',warmupPairs:2,measuredPairs:20,rowsPerBatch:500,pageSize:50,allSyntheticRawFieldsVisible:true,cases,elapsedMs:performance.now()-start,nodePeakRssBytes:process.resourceUsage().maxRSS*1024},null,2));
 console.log(JSON.stringify({status:'passed',elapsedMs:performance.now()-start,cases:cases.map(c=>({type:c.type,batch:c.batch,shape:c.shape,p50:[c.baseline.p50,c.reference.p50],p95:[c.baseline.p95,c.reference.p95]}))}));
}finally{await db.end()}
