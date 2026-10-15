// Standalone synthetic storage experiment. Never accepts an arbitrary DB URL.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,writeFile,stat,readFile} from 'node:fs/promises';
import {join,resolve,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {encodeRows,decodeRows,digest} from './source-codec.mjs';
const args=process.argv.slice(2),value=k=>args[args.indexOf(k)+1];
if(!args.includes('--run-synthetic')||!args.includes('--output')||!args.includes('--pg-module'))throw new Error('EXPLICIT_SYNTHETIC_ARGUMENTS_REQUIRED');
const output=resolve(value('--output')),container='cogentia-structural-pg-01a0f29a';
assert.match(basename(output),/^measurements(?:-ref)?$/);
await mkdir(output,{mode:0o700});
const docker=(a)=>execFileSync('docker',a,{encoding:'utf8',timeout:120000,maxBuffer:16*1024**2});
const info=JSON.parse(docker(['inspect',container]))[0];
assert.equal(info.Config.Labels.task,'structural-prototypes-01a0f29a');
const binding=info.NetworkSettings.Ports['5432/tcp'][0];assert.equal(binding.HostIp,'127.0.0.1');
const {Client}=(await import(pathToFileURL(resolve(value('--pg-module'))))).default;
const config={host:'127.0.0.1',port:Number(binding.HostPort),user:'synthetic',password:'Synthetic-Only-Storage-2026',database:'cogentia-local',statement_timeout:15000};
const client=new Client(config);await client.connect();
const started=performance.now(),metrics={scope:'synthetic-pg17-storage-not-business-acceptance',rows:10000,batchRows:500,denseRows:5000,sparseRows:5000,sourceBusinessMatchFraction:1,variants:[],limitations:['100% exact synthetic source/business matches; not measured production duplicate rate','No actual RBAC/month-lock/refund/reconciliation or application migration','One sequential smoke, not stable production p95; text/jsonb measured separately']};
const snapshots=[],floor=2.5*1024**3;
function budget(phase){
 const df=execFileSync('colima',['ssh','--','df','-k','/var/lib/docker'],{encoding:'utf8',timeout:10000});
 const free=Number(df.trim().split('\n').at(-1).trim().split(/\s+/)[3])*1024;
 const used=Number(docker(['exec',container,'sh','-c','du -sk "$PGDATA"']).split(/\s+/)[0])*1024;
 snapshots.push({phase,freeBytes:free,pgDataAllocatedBytes:used,elapsedMs:performance.now()-started});
 if(free<floor||used>1024**3||performance.now()-started>15*60000)throw new Error('PG_BUDGET_EXCEEDED');
}
const rowsFor=batch=>Array.from({length:500},(_,j)=>{const i=batch*500+j,sparse=batch>=10;return{sourceIndex:j+1,rowNo:2+Math.floor(j/2),quantity:i%5,sourceValues:Object.fromEntries(Array.from({length:127},(_,col)=>col).flatMap(col=>sparse&&(i+col)%16!==0?[]:[[ `合成原始字段名称_${String(col).padStart(3,'0')}`,col%3===0?'':col%7===0?null:col%5===0?i%4:`合成值-${i}-${col}`]]))}});
const context=batch=>({warehouseId:`synthetic-warehouse-${batch%2}`,parserVersion:'parser-1',schemaVersion:'schema-1'});
const parse=x=>typeof x==='string'?JSON.parse(x):x;
const p95=a=>[...a].sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1];
async function loadBatch(db,schema,batch,candidate){
 const id=`batch-${batch}`, result=await db.query(`SELECT row_no,source_json FROM ${schema}.source_rows WHERE batch_id=$1 ORDER BY row_no`,[id]);
 const header=(await db.query(`SELECT dictionary_json,source_sha FROM ${schema}.batches WHERE id=$1`,[id])).rows[0];
 if(!candidate){const rows=result.rows.map(r=>parse(r.source_json));assert.equal(digest(rows),header.source_sha);return rows}
 const dictionary=header.dictionary_json;
 return decodeRows({format:2,dictionary,dictionarySha:digest(dictionary),sourceSha:header.source_sha,rows:result.rows.map(r=>parse(r.source_json))});
}
async function tableDigests(db,schema){
 const result={};
 for(const [table,order]of [['batches','id'],['source_rows','batch_id,row_no'],['business_lines','id'],['legacy_history','id']]){
  result[table]=(await db.query(`SELECT count(*)::integer rows,encode(sha256(convert_to(string_agg(encode(sha256(convert_to(row_to_json(t)::text,'UTF8')),'hex'),'' ORDER BY ${order}),'UTF8')),'hex') sha256 FROM ${schema}.${table} t`)).rows[0];
 }
 return result;
}
try{
 metrics.server=(await client.query("SELECT version() version,current_setting('default_toast_compression') compression,current_setting('block_size') block_size")).rows[0];
 const variants=args.includes('--reference-only')?[['reference_text','text',false,true],['reference_jsonb','jsonb',false,true]]:[['legacy_text','text',false],['dense2_text','text',true],['legacy_jsonb','jsonb',false],['dense2_jsonb','jsonb',true]];
 for(const [schema,type,candidate,referenceOnly=false]of variants){
  budget(`${schema}-before`);
  await client.query(`CREATE SCHEMA ${schema};CREATE TABLE ${schema}.batches(id text PRIMARY KEY,dictionary_json jsonb,source_sha text NOT NULL);
   CREATE TABLE ${schema}.source_rows(batch_id text REFERENCES ${schema}.batches(id),row_no integer,source_json ${type} NOT NULL,matched_json ${type},PRIMARY KEY(batch_id,row_no));
   CREATE TABLE ${schema}.business_lines(id integer PRIMARY KEY,batch_id text NOT NULL,source_index integer NOT NULL,data_json jsonb NOT NULL);
   CREATE INDEX ON ${schema}.business_lines(batch_id,source_index);
   CREATE TABLE ${schema}.legacy_history(id integer PRIMARY KEY,payload jsonb NOT NULL);`);
  const begin=(await client.query('SELECT pg_current_wal_insert_lsn() lsn')).rows[0].lsn;
  const writeStart=performance.now();
  for(let b=0;b<20;b++){
   const rows=rowsFor(b),encoded=encodeRows(rows,context(b),{format:2});
   const data=rows.map((row,i)=>{const{sourceValues,...metadata}=row;return{row_no:row.sourceIndex,source:candidate?encoded.rows[i]:row,matched:{sourceIndex:row.sourceIndex,rowNo:row.rowNo,quantity:row.quantity,shopId:'synthetic-shop'},business:(candidate||referenceOnly)?{...metadata,sourceRef:{batchId:`batch-${b}`,sourceIndex:row.sourceIndex}}:row,id:b*500+i}});
   await client.query('BEGIN');
   try{
    await client.query(`INSERT INTO ${schema}.batches VALUES($1,$2,$3)`,[`batch-${b}`,candidate?encoded.dictionary:null,digest(rows)]);
    await client.query(`INSERT INTO ${schema}.source_rows SELECT $1,(e->>'row_no')::integer,(e->'source')::${type},(e->'matched')::${type} FROM jsonb_array_elements($2::jsonb)e`,[`batch-${b}`,JSON.stringify(data)]);
    await client.query(`INSERT INTO ${schema}.business_lines SELECT (e->>'id')::integer,$1,(e->>'row_no')::integer,e->'business' FROM jsonb_array_elements($2::jsonb)e`,[`batch-${b}`,JSON.stringify(data)]);
    await client.query('COMMIT');
   }catch(error){await client.query('ROLLBACK');throw error}
   if(b%5===4)budget(`${schema}-batch-${b}`);
  }
  for(let i=0;i<5;i++)await client.query(`INSERT INTO ${schema}.legacy_history VALUES($1,$2)`,[i,JSON.stringify({format:0,rows:[{rowNo:2,quantity:i}],note:'synthetic rows-only history: never invent sourceValues'})]);
  const writeMs=performance.now()-writeStart;
  const walBytes=Number((await client.query('SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(),$1) bytes',[begin])).rows[0].bytes);
  for(const table of ['batches','source_rows','business_lines','legacy_history'])await client.query(`ANALYZE ${schema}.${table}`);
  const sizes=(await client.query(`SELECT c.relname,pg_relation_size(c.oid)::bigint heap_bytes,pg_indexes_size(c.oid)::bigint index_bytes,pg_total_relation_size(c.oid)::bigint total_bytes,CASE WHEN c.reltoastrelid<>0 THEN pg_total_relation_size(c.reltoastrelid) ELSE 0 END::bigint toast_bytes FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r' ORDER BY c.relname`,[schema])).rows;
  const compression=(await client.query(`SELECT pg_column_compression(source_json) compression,count(*)::int rows,avg(pg_column_size(source_json)) stored_bytes FROM ${schema}.source_rows GROUP BY 1`)).rows;
  const reads=[],queries=[];
  for(let b=0;b<20;b++){let t=performance.now();const rows=await loadBatch(client,schema,b,candidate);reads.push(performance.now()-t);assert.deepEqual(rows,rowsFor(b));}
  for(let i=0;i<20;i++){const b=i%20,t=performance.now();await client.query((candidate||referenceOnly)?`SELECT l.id,l.data_json,s.source_json FROM ${schema}.business_lines l JOIN ${schema}.source_rows s ON s.batch_id=l.batch_id AND s.row_no=l.source_index WHERE l.batch_id=$1 ORDER BY l.id LIMIT 100`:`SELECT id,data_json FROM ${schema}.business_lines WHERE batch_id=$1 ORDER BY id LIMIT 100`,[`batch-${b}`]);queries.push(performance.now()-t)}
  const plan=(await client.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT source_json FROM ${schema}.source_rows WHERE batch_id='batch-0' ORDER BY row_no`)).rows[0]['QUERY PLAN'];
  budget(`${schema}-before-dump`);
  const dumpPath=`/result/${basename(output)}/${schema}.dump`,t=performance.now();
  docker(['exec',container,'pg_dump','-U','synthetic','-d','cogentia-local','-Fc','-n',schema,'-f',dumpPath]);
  const dumpMs=performance.now()-t;
  const listing=docker(['exec',container,'pg_restore','--list',dumpPath]);assert.ok(listing.includes('TABLE DATA'));
  await writeFile(join(output,`${schema}.list.txt`),listing);
  const originalTableDigests=await tableDigests(client,schema);
  const restoreDb=`restore_${schema}`;await client.query(`CREATE DATABASE ${restoreDb}`);
  const restoreStart=performance.now();docker(['exec',container,'pg_restore','-U','synthetic','-d',restoreDb,'--exit-on-error',dumpPath]);
  const restored=new Client({...config,database:restoreDb});await restored.connect();
  for(let b=0;b<20;b++)assert.deepEqual(await loadBatch(restored,schema,b,candidate),rowsFor(b));
  assert.equal((await restored.query(`SELECT count(*)::int n FROM ${schema}.legacy_history`)).rows[0].n,5);
  assert.equal((await restored.query(`SELECT count(*)::int n FROM ${schema}.business_lines`)).rows[0].n,10000);
  assert.deepEqual(await tableDigests(restored,schema),originalTableDigests);await restored.end();
  const restoreAndVerifyMs=performance.now()-restoreStart;
  const dumpInfo=await stat(join(output,`${schema}.dump`));
  metrics.variants.push({schema,type,candidate,referenceOnly,writeMs,walBytes,sizes,compression,batchReadDecodeVerifyP95Ms:p95(reads),batchReadSamples:reads,detailQuery100P95Ms:p95(queries),detailQuerySamples:queries,plan,dumpBytes:dumpInfo.size,dumpMs,restoreAndVerifyMs,restoredSourceRows:10000,preservedLegacyBatches:5,restoredTableDigests:originalTableDigests});
  budget(`${schema}-complete`);await writeFile(join(output,'metrics.partial.json'),JSON.stringify({...metrics,snapshots},null,2));
 }
 if(!args.includes('--reference-only')){
 budget('duplicate-index-before');
 await client.query('CREATE INDEX synthetic_duplicate_batch_idx ON legacy_text.source_rows(batch_id,row_no)');
 const duplicateBytes=Number((await client.query("SELECT pg_relation_size('legacy_text.synthetic_duplicate_batch_idx') bytes")).rows[0].bytes);
 const beforePlan=(await client.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT source_json FROM legacy_text.source_rows WHERE batch_id='batch-0' ORDER BY row_no")).rows[0]['QUERY PLAN'];
 await client.query('DROP INDEX legacy_text.synthetic_duplicate_batch_idx');
 assert.equal((await client.query("SELECT count(*)::int n FROM pg_constraint WHERE conrelid='legacy_text.source_rows'::regclass AND contype='p'")).rows[0].n,1);
 const afterPlan=(await client.query("EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) SELECT source_json FROM legacy_text.source_rows WHERE batch_id='batch-0' ORDER BY row_no")).rows[0]['QUERY PLAN'];
 assert.deepEqual(await loadBatch(client,'legacy_text',0,false),rowsFor(0));
 metrics.duplicateIndex={scope:'only synthetic ordinary index created and removed',bytes:duplicateBytes,beforePlan,afterPlan,primaryKeyRetained:true};
 }
 budget('complete');
 metrics.status='passed';
}catch(error){metrics.status='failed';metrics.error=error.message;process.exitCode=1}
finally{metrics.snapshots=snapshots;metrics.elapsedMs=performance.now()-started;await client.end();await writeFile(join(output,'metrics.json'),JSON.stringify(metrics,null,2));console.log(JSON.stringify({status:metrics.status,error:metrics.error,variants:metrics.variants.map(v=>({schema:v.schema,totalRelationBytes:v.sizes.reduce((n,x)=>n+Number(x.total_bytes),0),dumpBytes:v.dumpBytes,readP95Ms:v.batchReadDecodeVerifyP95Ms}))}))}
