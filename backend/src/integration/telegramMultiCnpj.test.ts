import {readFileSync} from 'fs';
import {join} from 'path';
import {randomBytes} from 'crypto';
import type {AddressInfo} from 'net';
import jwt from 'jsonwebtoken';
import app from '../server';
import {dbStore as db} from '../services/dbStore';
import {pollOnce} from '../services/telegram';
import {MockGeneratorService} from '../services/mockGenerator';
import type {Tenant, Policy, InternalUser} from '../types';

test('Smoke Telegram: menu, múltiplos CNPJs, aprovar/recusar, análise, escolha fiscal e isolamento',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const saved=process.env;
    const key=randomBytes(32).toString('hex');
    process.env.JWT_SECRET=key;
    process.env.INTERNAL_API_KEY=key;
    process.env.TELEGRAM_ENV='teste';
    process.env.TELEGRAM_BOT_TOKEN='offline';
    db.telegramOffset=0;
    db.botContacts=[];db.telegramCompanyRequests=[];db.channelBlocks=[];db.fiscalDocuments=[];db.averbacoes=[];
    db.documentRules=[];db.policyRules=[];db.insurerCoverages=[];db.policyBusinessSettings=[];db.policyTitularityRules=[];
    const company=(id:string,cnpj:string,ambiente='teste')=>({id,cnpj,ambiente,role:'TRANSPORTADOR',status:'ATIVO',
      conta_ativada:true,razao_social:'Empresa '+id} as Tenant);
    const a=company('A','11111111000111'),b=company('B','98765432000188'),c=company('C','12ABC345000199');
    const foreign=company('D','77777777000177');
    db.tenants=[a,b,foreign,company('prod',c.cnpj,'producao')];
    db.internalUsers=[{id:'lab-admin',role:'ADM',status:'ATIVO'},{id:'lab-agent',role:'AGENTE',status:'ATIVO'}] as InternalUser[];
    db.policies=[a,b,foreign].map(t=>({id:t.id+'-p',tenant_id:t.id,ramo:'RCTRC',numero_apolice:'HML',
      status:'ATIVA',insurer_id:'ins',broker_id:'br',vigencia_inicio:'2026-01-01',vigencia_fim:'2027-12-31',
      aceita_averbacao_como_destinatario:true} as Policy));
    const xml=readFileSync(join(__dirname,'fixtures/CTe-Telegram-261226.xml'),'utf8');
    let downloadedXml=xml;
    const http=global.fetch;
    const server=app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server.once('listening',resolve));
    const origin='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const lab=async(body:object,role='ADM')=>{
      const r=await http(origin+'/api/v1/admin/test-lab/bot-contacts',{method:'POST',headers:{
        'Content-Type':'application/json','x-internal-api-key':key,
        ...(role?{Authorization:'Bearer '+jwt.sign({actor_type:'INTERNAL_USER',role,user_id:role==='ADM'?'lab-admin':'lab-agent'},key,{expiresIn:600})}:{})},body:JSON.stringify(body)});
      return {status:r.status,body:await r.json() as any};
    };
    let updates:unknown[]=[];
    const sent:{text:string;reply_markup?:any;chat_id:number}[]=[];
    let failAnalysis=false;
    const acks:any[]=[];
    let reads=0;
    const mock=jest.spyOn(global,'fetch').mockImplementation(async(url,opts)=>{
      const endpoint=String(url);
      if(endpoint.endsWith('/getUpdates'))return Response.json({ok:true,result:updates});
      if(endpoint.endsWith('/answerCallbackQuery')){acks.push(JSON.parse(String(opts?.body)));return Response.json({ok:true,result:true})}
      if(endpoint.endsWith('/getFile'))return Response.json({ok:true,result:{file_path:'documents/file_multi.xml'}});
      if(endpoint.endsWith('/file_multi.xml')){reads++;return new Response(downloadedXml)}
      if(endpoint.endsWith('/sendMessage')){
        const payload=JSON.parse(String(opts?.body));
        if(failAnalysis && payload.text.startsWith('Análise de CNPJ'))return Response.json({ok:false},{status:403});
        sent.push(payload);
        return Response.json({ok:true,result:true});
      }
      throw Error('Unexpected network call');
    });
    let seq=0;
    const next=async(message?:object,chat=19871)=>{
      const before=sent.length;
      updates=message?[{update_id:++seq,message:{chat:{type:'private',id:chat},from:{id:chat,first_name:'Ana',is_bot:false},...message}}]:[];
      await pollOnce();
      return sent.slice(before).map(x=>x.text).join('\n');
    };
    const say=(text:string)=>next({text});
    const buttons=()=>sent.at(-1)?.reply_markup?.inline_keyboard?.flat()||[];
    const button=(label:string)=>{const b=buttons().find((b:any)=>b.text.includes(label));expect(b).toBeDefined();expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);return b.callback_data as string};
    const tap=async(label:string,raw?:string,from=19871)=>{
      const before=sent.length;
      updates=[{update_id:++seq,callback_query:{id:String(seq),from:{id:from,first_name:'Ana',is_bot:false},message:{chat:{type:'private',id:19871}},data:raw||button(label)}}];
      await pollOnce();return sent.slice(before).map(x=>x.text).join('\n');
    };
    const decide=async(tenant:Tenant,action:'approve'|'reject')=>{
      const contact=db.botContacts.find(c=>c.tenant===tenant.id&&c.status==='PENDENTE')!;
      expect(contact).toBeDefined();
      return lab({action,id:contact.id,tenant:tenant.id,cnpj:tenant.cnpj});
    };
    const request=async(cnpj:string)=>{
      expect(await say('Vincular outro CNPJ')).toContain('Informe o CNPJ');
      expect(await say(cnpj)).toContain('Sim ou Não');
      expect(await say('Sim')).toContain('pendente');
    };
    const document={document:{file_name:'CTe.xml',file_id:'one',file_size:Buffer.byteLength(xml)}};
    try{
      expect((await lab({action:'list'},'')).status).toBe(401);
      expect((await lab({action:'list'},'AGENTE')).status).toBe(403);
      expect(await say('/start')).toContain('contato');
      expect(await next({contact:{user_id:19871,phone_number:'5511999998888'}})).toContain('CNPJ');
      expect(await say(a.cnpj)).toContain('Empresa A');
      expect(buttons().find((b:any)=>b.text.includes('Sim, confirmar'))?.style).toBe('success');
      const confirm=button('Sim, confirmar');
      expect(await tap('',confirm,19872)).toBe('');expect(acks.at(-1).show_alert).toBe(true);
      expect(await tap('',confirm)).toContain('pendente');
      expect(await tap('',confirm)).toBe('');expect(acks.at(-1).show_alert).toBe(true);
      expect(buttons().map((b:{text:string})=>b.text)).toContain('➕ Vincular outro CNPJ');
      expect((await decide(a,'approve')).status).toBe(200);
      expect(await next()).toContain('Empresa A');
      expect(await say('Meus CNPJs')).toContain('AUTORIZADO');
      await request(b.cnpj);
      expect((await decide(b,'reject')).status).toBe(200);
      expect(await next()).toContain('RECUSADO');
      expect(await say('Meus CNPJs')).toContain('Empresa A');
      // B ainda não pode receber o documento; A continua averbando.
      expect(await next(document)).toContain('SUCESSO');
      expect(db.fiscalDocuments.map(d=>d.tenant_id)).toEqual(['A']);
      await request(b.cnpj);
      expect((await decide(b,'approve')).status).toBe(200);
      expect(await next()).toContain('Empresa B');
      const list=await say('Meus CNPJs');
      expect(list).toContain('Empresa A');expect(list).toContain('Empresa B');
      await request('12.ABC.345/0001-99');
      const r=db.telegramCompanyRequests.find(r=>r.cnpj===c.cnpj)!;
      expect(r).toBeDefined();
      expect((await lab({action:'list'})).body.contacts.find((x:any)=>x.id===r.id)).toMatchObject({kind:'analysis',enabled:false,candidates:[]});
      expect((await lab({action:'approve',kind:'analysis',id:r.id,tenant:'prod',cnpj:r.cnpj})).status).toBe(409);
      expect((await lab({action:'approve',kind:'analysis',id:r.id,tenant:a.id,cnpj:r.cnpj})).status).toBe(409);
      // Criar o cadastro válido é uma ação distinta; o pedido não cria empresa.
      db.tenants.push({...c,conta_ativada:false});
      expect((await lab({action:'approve',kind:'analysis',id:r.id,tenant:c.id,cnpj:r.cnpj})).status).toBe(409);
      db.tenants.find(t=>t.id===c.id)!.conta_ativada=true;
      const duplicate=company('C-2',c.cnpj);
      db.tenants.push(duplicate);
      expect((await lab({action:'list'})).body.contacts.find((x:any)=>x.id===r.id).candidates).toEqual([
        {id:c.id,company:c.razao_social,cnpj:c.cnpj},{id:duplicate.id,company:duplicate.razao_social,cnpj:duplicate.cnpj}]);
      expect((await lab({action:'approve',kind:'analysis',id:r.id,cnpj:r.cnpj})).status).toBe(409);
      expect((await lab({action:'approve',kind:'analysis',id:r.id,tenant:c.id,cnpj:r.cnpj})).status).toBe(200);
      expect(db.botContacts.find(x=>x.tenant===c.id)).toMatchObject({status:'ATIVO',by:'lab-admin',chat:19871});
      expect(db.botContacts.some(x=>x.tenant==='C-2')).toBe(false);
      expect(r.notify).toBe(true);
      failAnalysis=true;
      expect(await next()).toBe('');
      expect(r.notifyAttemptAt).toBeGreaterThan(0);
      failAnalysis=false;r.notifyAttemptAt=0;
      expect(await next()).toContain('APROVADO');
      expect(r.notify).toBe(false);
      await request('55555555000155');
      const denied=db.telegramCompanyRequests.find(r=>r.cnpj==='55555555000155')!;
      expect((await lab({action:'reject',kind:'analysis',id:denied.id,cnpj:denied.cnpj})).status).toBe(200);
      expect(await next()).toContain('RECUSADO');
      expect((await lab({action:'list'})).body.contacts).toHaveLength(0);
      const choice=await next(document);
      expect(choice).toContain('1,2 ou Todas');
      expect(choice).toContain('Empresa A');expect(choice).toContain('Empresa B');
      expect(choice).not.toContain('Empresa C');
      expect(db.fiscalDocuments).toHaveLength(1);
      expect(await tap('2. Empresa B')).toContain('Selecionados: 1');
      expect(db.fiscalDocuments).toHaveLength(1);
      expect(await tap('Confirmar envio')).toContain('Empresa B');
      expect(db.fiscalDocuments.map(d=>d.tenant_id).sort()).toEqual(['A','B']);
      expect(await next(document)).toContain('Todas');
      db.channelBlocks.push({tenant:b.id,channel:'TELEGRAM',owner:'insurer:ins',by:'admin'});
      const final=await say('Todas');
      expect(final).toContain('Destino indisponível');expect(final).toContain('duplicado');
      expect(db.averbacoes).toHaveLength(2);
      expect(db.fiscalDocuments.filter(d=>d.tenant_id==='B')).toHaveLength(1);
      expect(db.fiscalDocuments.filter(d=>d.tenant_id==='A'&&d.status==='DUPLICADO')).toHaveLength(1);
      downloadedXml=MockGeneratorService.generateMockXML({tenantId:foreign.id,tipoDoc:'CTE',documentNumber:202,
        tpAmbSefaz:2,incluirProtocoloSefaz:true,cStatSefaz:'100',emissionDate:'2026-12-01T12:00:00Z',contraparteCnpj:'88888888000188'});
      expect(await next({document:{...document.document,file_size:Buffer.byteLength(downloadedXml)}})).toContain('Nenhuma empresa autorizada');
      expect(db.fiscalDocuments.some(d=>d.tenant_id===foreign.id)).toBe(false);
      downloadedXml=xml;
      expect(await say('Meus CNPJs')).toContain('INDISPONÍVEL / BLOQUEADO');
      expect(await say('/consultar')).not.toContain('Empresa B');
      expect(await tap('Empresa A')).toContain('Como deseja consultar');
      expect(await tap('Nº documento')).toContain('número do documento fiscal');
      expect(await say(db.averbacoes[0].numero_documento!)).toContain('SUCESSO');
      expect(await tap('Outra consulta')).toContain('Como deseja consultar');
      expect(await tap('Data e hora')).toContain('Selecione uma data');
      expect(await tap('Hoje')).toContain('Selecione uma hora');
      expect(await tap('Dia inteiro')).toContain('SUCESSO');
      const detail=buttons().find((b:any)=>b.text.includes('SUCESSO'))?.callback_data;
      expect(detail).toBeDefined();
      db.botContacts.find(c=>c.tenant==='A')!.status='REVOGADO';
      expect(await tap('',detail)).not.toContain(db.averbacoes[0].protocolo_interno_averbacao);
      db.botContacts.find(c=>c.tenant==='A')!.status='ATIVO';
      const before=reads;
      expect(await next(document,19872)).toContain('Compartilhe seu contato');
      expect(reads).toBe(before);
      expect(await next({text:'/empresas'},19872)).toContain('contato');
      process.env.TELEGRAM_ENV='producao';
      expect((await lab({action:'list'})).status).toBe(403);
    }finally{
      mock.mockRestore();server.closeAllConnections();
      await new Promise<void>(resolve=>server.close(()=>resolve()));
      process.env=saved;
    }
  });
},30000);
