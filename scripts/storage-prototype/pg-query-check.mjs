// Read-only follow-up on the exclusively owned synthetic benchmark database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const args=process.argv.slice(2),arg=k=>args[args.indexOf(k)+1];
if(!args.includes('--run-synthetic')||!args.includes('--output')||!args.includes('--pg-module'))throw new Error('EXPLICIT_ARGUMENTS_REQUIRED');
const name='cogentia-structural-pg-01a0f29a';
const info=JSON.parse(execFileSync('docker',['inspect',name],{encoding:'utf8'}))[0];
assert.equal(info.Config.Labels.task,'structural-prototypes-01a0f29a');
const binding=info.NetworkSettings.Ports['5432/tcp'][0];assert.equal(binding.HostIp,'127.0.0.1');
const {Client}=(await import(pathToFileURL(arg('--pg-module')))).default;
const db=new Client({host:'127.0.0.1',port:+binding.HostPort,user:'synthetic',password:'Synthetic-Only-Storage-2026',database:'cogentia-local',statement_timeout:15000});
await db.connect();await db.query('SET default_transaction_read_only=on');
const results=[];
try{
 for(const type of ['text','jsonb']){
  const base=`legacy_${type}`,ref=`reference_${type}`;
  const rebuilt="(l.data_json-'sourceRef')||jsonb_build_object('sourceValues',s.source_json::jsonb->'sourceValues')";
  const check=(await db.query(`SELECT count(*)::int rows,count(*) FILTER(WHERE (${rebuilt}) IS DISTINCT FROM b.data_json)::int mismatches,count(*) FILTER(WHERE s.batch_id IS NULL)::int missing FROM ${ref}.business_lines l LEFT JOIN ${ref}.source_rows s ON s.batch_id=l.batch_id AND s.row_no=l.source_index JOIN ${base}.business_lines b ON b.id=l.id`)).rows[0];
  assert.deepEqual(check,{rows:10000,mismatches:0,missing:0});
  for(const batch of ['batch-0','batch-10']){
   const queries={
    detailBase:`SELECT l.id,l.data_json FROM ${base}.business_lines l WHERE l.batch_id=$1 ORDER BY l.id LIMIT 100`,
    detailReference:`SELECT l.id,${rebuilt} data_json FROM ${ref}.business_lines l JOIN ${ref}.source_rows s ON s.batch_id=l.batch_id AND s.row_no=l.source_index WHERE l.batch_id=$1 ORDER BY l.id LIMIT 100`,
    exportBase:`SELECT l.id,l.data_json FROM ${base}.business_lines l WHERE l.batch_id=$1 ORDER BY l.id`,
    exportReference:`SELECT l.id,${rebuilt} data_json FROM ${ref}.business_lines l JOIN ${ref}.source_rows s ON s.batch_id=l.batch_id AND s.row_no=l.source_index WHERE l.batch_id=$1 ORDER BY l.id`,
    searchBase:`SELECT l.id FROM ${base}.business_lines l WHERE l.batch_id=$1 AND COALESCE(l.data_json->'sourceValues'->>'合成原始字段名称_001','') LIKE '%合成值-%' ORDER BY l.id`,
    searchReference:`SELECT l.id FROM ${ref}.business_lines l JOIN ${ref}.source_rows s ON s.batch_id=l.batch_id AND s.row_no=l.source_index WHERE l.batch_id=$1 AND COALESCE(s.source_json::jsonb->'sourceValues'->>'合成原始字段名称_001','') LIKE '%合成值-%' ORDER BY l.id`,
   };
   const rows={},plans={};
   for(const [key,sql]of Object.entries(queries)){
    rows[key]=(await db.query(sql,[batch])).rows;
    plans[key]=(await db.query('EXPLAIN (ANALYZE,BUFFERS,SERIALIZE TEXT,FORMAT JSON) '+sql,[batch])).rows[0]['QUERY PLAN'];
   }
   for(const key of ['detail','export','search'])assert.deepEqual(rows[key+'Reference'],rows[key+'Base']);
   results.push({type,batch,check,rowCounts:Object.fromEntries(Object.entries(rows).map(([k,v])=>[k,v.length])),plans});
  }
 }
 await writeFile(arg('--output'),JSON.stringify({scope:'synthetic-read-only-reconstructed-detail-export-search',status:'passed',results},null,2));
 console.log(JSON.stringify({status:'passed',reconstructedBusinessRowsPerType:10000,missingReferences:0,cases:results.map(r=>({type:r.type,batch:r.batch,times:Object.fromEntries(Object.entries(r.plans).map(([k,v])=>[k,v[0]['Execution Time']]))}))}));
}finally{await db.end()}
