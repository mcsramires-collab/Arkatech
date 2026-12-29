import app from '../server';
import { dbStore } from '../services/dbStore';
import { AddressInfo } from 'net';
import { quality360Stage } from '../routes/quality360Target';

test('Quality360 somente atesta ambiente dedicado, chave correta e nenhuma transportadora de produção', async () => {
  await dbStore.runTestLabEphemeral(async () => {
    const saved={...process.env};
    const server=app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/quality360-target';
    const key='test-only-'+ 'a'.repeat(40);
    try {
      process.env.QUALITY360_HOMOLOGATION='true';
      process.env.QUALITY360_TARGET_KEY=key;
      process.env.TELEGRAM_ENV='teste';
      dbStore.tenants=[];
      expect(quality360Stage()).toBe(true);
      expect((await fetch(url)).status).toBe(404);
      expect((await fetch(url,{headers:{'x-quality360-target-key':'wrong'}})).status).toBe(404);
      const request=()=>fetch(url,{headers:{'x-quality360-target-key':key}});
      const ok=await request();expect(ok.status).toBe(200);
      expect(await ok.json()).toEqual({protocol:1,environment:'teste',isolated:true});
      dbStore.tenants.push({role:'TRANSPORTADOR',ambiente:'producao'} as any);
      let blocked=await request();expect(blocked.status).toBe(409);expect(await blocked.json()).toMatchObject({code:'NON_TEST_TRANSPORTERS',isolated:false});
      dbStore.tenants=[];
      process.env.TELEGRAM_ENV='producao';
      blocked=await request();expect(blocked.status).toBe(409);expect(await blocked.json()).toMatchObject({code:'TELEGRAM_ENV_NOT_TEST'});
      process.env.TELEGRAM_ENV='teste';
      delete process.env.QUALITY360_HOMOLOGATION;
      blocked=await request();expect(blocked.status).toBe(409);expect(await blocked.json()).toMatchObject({code:'HOMOLOGATION_DISABLED'});
    } finally { server.closeAllConnections(); server.close(); process.env=saved; }
  });
});

test('criação via seguradora usa teste apenas quando a instância Quality360 está habilitada', async () => {
  await dbStore.runTestLabEphemeral(async () => {
    const saved={...process.env};
    const server=app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/admin/insurer-clients';
    const internal='test-only-'+ 'b'.repeat(40);
    const create=(cnpj:string,broker_id='q-broker',insurer_id='q-insurer')=>fetch(url,{method:'POST',headers:{'content-type':'application/json','x-internal-api-key':internal},body:JSON.stringify({cnpj,razao_social:'Quality360 local',insurer_id,broker_id,ramo:'RCTRC',numero_apolice:'Q360'})});
    try {
      process.env.QUALITY360_HOMOLOGATION='true';
      process.env.QUALITY360_TARGET_KEY='test-only-'+ 'a'.repeat(40);
      process.env.TELEGRAM_ENV='teste';
      process.env.INTERNAL_API_KEY=internal;
      dbStore.tenants=[];
      dbStore.policies=[];
      dbStore.insurers=[{id:'q-insurer',nome:'Q360'} as any];
      dbStore.brokers=[{id:'q-broker',nome:'Q360',partner_type:'CORRETORA'} as any,{id:'q-assessoria',nome:'Assessoria HML',partner_type:'ASSESSORIA'} as any];
      for (const [broker,insurer] of [['missing','q-insurer'],['q-assessoria','q-insurer'],['q-broker','missing']]) {
        const rejected=await create('00000000000001',broker,insurer);
        expect(rejected.status).toBe(400);
        expect(dbStore.tenants).toHaveLength(0);
        expect(dbStore.policies).toHaveLength(0);
      }
      const res=await create('00000000000001');
      expect(res.status).toBe(200);
      const created=await res.json() as any;
      expect(created.tenant.ambiente).toBe('teste');
      expect(created.convite.enviado).toBe(false); // nenhum destinatário real
      const assume=url+'/'+created.tenant.id+'/assume-policy';
      for(const broker_id of ['missing','q-assessoria']){
        const rejected=await fetch(assume,{method:'POST',headers:{'content-type':'application/json','x-internal-api-key':internal},body:JSON.stringify({insurer_id:'q-insurer',broker_id,ramo:'RCTRC'})});
        expect(rejected.status).toBe(400);
        expect(dbStore.policies[0].broker_id).toBe('q-broker');
      }
      process.env.TELEGRAM_ENV='producao';
      expect((await create('00000000000002')).status).toBe(503);
      expect(dbStore.tenants).toHaveLength(1);
      delete process.env.QUALITY360_HOMOLOGATION;
      const normal=await create('00000000000003');
      expect(normal.status).toBe(200);
      expect((await normal.json() as any).tenant.ambiente).toBe('producao');
    } finally { server.closeAllConnections(); server.close(); process.env=saved; }
  });
});

