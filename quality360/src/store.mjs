import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {selection} from './catalog.mjs';
export class Store {
  constructor(dir){
    this.dir=dir;mkdirSync(dir,{recursive:true,mode:0o700});
    this.db=new DatabaseSync(join(dir,'quality.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,source TEXT NOT NULL,ids TEXT NOT NULL,status TEXT NOT NULL,results TEXT NOT NULL,created INTEGER NOT NULL,started INTEGER,finished INTEGER,cancel INTEGER DEFAULT 0,schedule_key TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
    // Um único processo/replica. Após reinício, nunca repetir uma mutação às cegas.
    this.db.prepare("UPDATE runs SET status='INTERRUPTED',finished=? WHERE status='RUNNING'").run(Date.now());
  }
  enqueue(ids,source='panel',scheduleKey=null){
    ids=selection(ids);
    if(scheduleKey&&this.db.prepare('SELECT id FROM runs WHERE schedule_key=?').get(scheduleKey))return null;
    const active=this.db.prepare("SELECT count(*) n FROM runs WHERE status IN ('QUEUED','RUNNING')").get().n;
    if(active>=5)throw new Error('Fila cheia (limite 5)');
    const id=randomUUID();
    this.db.prepare('INSERT INTO runs(id,source,ids,status,results,created,schedule_key) VALUES(?,?,?,?,?,?,?)').run(id,source,JSON.stringify(ids),'QUEUED','[]',Date.now(),scheduleKey);
    return id;
  }
  parse(row){if(!row)return null;return {...row,ids:JSON.parse(row.ids),results:JSON.parse(row.results)};}
  get(id){return this.parse(this.db.prepare('SELECT * FROM runs WHERE id=?').get(id));}
  list(){return this.db.prepare('SELECT * FROM runs ORDER BY created DESC LIMIT 100').all().map(x=>this.parse(x));}
  claim(){
    const r=this.db.prepare("UPDATE runs SET status='RUNNING',started=? WHERE id=(SELECT id FROM runs WHERE status='QUEUED' ORDER BY created LIMIT 1) AND NOT EXISTS(SELECT 1 FROM runs WHERE status='RUNNING') RETURNING *").get(Date.now());
    return this.parse(r);
  }
  results(id,results){this.db.prepare("UPDATE runs SET results=? WHERE id=? AND status='RUNNING'").run(JSON.stringify(results),id);}
  finish(id,status,results){this.db.prepare("UPDATE runs SET status=?,results=?,finished=? WHERE id=? AND status='RUNNING'").run(status,JSON.stringify(results),Date.now(),id);}
  cancel(id){return this.db.prepare("UPDATE runs SET cancel=1,status=CASE WHEN status='QUEUED' THEN 'CANCELLED' ELSE status END,finished=CASE WHEN status='QUEUED' THEN ? ELSE finished END WHERE id=? AND status IN ('QUEUED','RUNNING')").run(Date.now(),id).changes>0;}
  meta(key,value){if(value!==undefined)this.db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,String(value));return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value;}
  prune(){
    // 30 dias, sem apagar registros em execução. Evidências apenas do próprio ID canônico.
    const cutoff=Date.now()-30*86400000;
    const rows=this.db.prepare("SELECT id FROM runs WHERE finished < ? AND status NOT IN ('RUNNING','QUEUED')").all(cutoff);
    for(const {id} of rows){if(!/^[a-f0-9-]{36}$/.test(id))continue;rmSync(join(this.dir,id),{recursive:true,force:true});this.db.prepare('DELETE FROM runs WHERE id=?').run(id);}
  }
  close(){this.db.close();}
}
export function resultStatus(results){
  if(results.some(r=>r.status==='FAIL'))return 'FAIL';
  if(results.some(r=>r.status==='BLOCKED'))return 'BLOCKED';
  if(results.some(r=>r.status==='CANCELLED'))return 'CANCELLED';
  return results.length&&results.every(r=>r.status==='PASS')?'PASS':'INTERRUPTED';
}
