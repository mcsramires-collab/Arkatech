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
      expect((await request()).status).toBe(404);
      dbStore.tenants=[];
      process.env.TELEGRAM_ENV='producao';
      expect((await request()).status).toBe(404);
      process.env.TELEGRAM_ENV='teste';
      delete process.env.QUALITY360_HOMOLOGATION;
      expect((await request()).status).toBe(404);
    } finally { server.closeAllConnections(); server.close(); process.env=saved; }
  });
});
