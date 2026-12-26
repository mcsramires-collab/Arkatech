import {randomBytes} from 'crypto';
import type {AddressInfo} from 'net';
import app from '../server';
import {dbStore as db} from '../services/dbStore';
import {bootstrapAdmin} from '../services/internalAccess';
import * as mail from '../services/portalIdentityEmailService';

test('ADM inicial, senha temporária, troca e recuperação de uso único',async()=>{
  await db.runTestLabEphemeral(async()=>{
    const saved=process.env;
    const secret=()=>randomBytes(20).toString('hex');
    const email='admin@example.test',senha=secret(),key=secret();
    process.env={...saved,JWT_SECRET:secret(),INTERNAL_API_KEY:key,ARCKATECH_ADMIN_EMAIL:email,
      ARCKATECH_ADMIN_PASSWORD:senha,RESEND_API_KEY:secret(),INTERNAL_PANEL_URL:'https://example.test'};
    const send=jest.spyOn(mail,'sendInternalReset').mockResolvedValue({enviado:true});
    const server=app.listen(0,'127.0.0.1');
    try{
      await new Promise<void>(resolve=>server.once('listening',resolve));
      const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/';
      const post=async(path:string,body:object,token='')=>{
        const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','x-internal-api-key':key,
          ...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
        return {http:r.status,data:await r.json() as any};
      };
      const login=(email:string,senha:string)=>post('auth/backoffice-login',{email,senha});
      db.internalUsers=[{id:'seed',role:'ADM',nome:'Admin ARCKATECH',email:'admin@arckatech.com.br',
        password_hash:'hash_placeholder',status:'ATIVO',created_at:new Date().toISOString()}];
      process.env.ARCKATECH_ADMIN_PASSWORD='curta';
      const warning=jest.spyOn(console,'warn').mockImplementation(()=>{});
      try{bootstrapAdmin()}finally{warning.mockRestore()}
      expect(db.internalUsers[0].email).toBe('admin@arckatech.com.br');
      process.env.ARCKATECH_ADMIN_PASSWORD=senha;
      bootstrapAdmin();
      process.env.ARCKATECH_ADMIN_PASSWORD=secret();
      bootstrapAdmin();
      expect(db.internalUsers).toHaveLength(1);
      expect(db.internalUsers[0].id).toBe("seed");
      const {data:{access_token:token}}=await login(email,senha);
      expect(token).toBeTruthy();
      const other={email:'second@example.test',nome:'Ana',role:'ADM'};
      expect((await post('internal/users',other)).http).toBe(401);
      const created=await post('internal/users',other,token);
      expect(created.data.user).not.toHaveProperty('password_hash');
      const temporary=created.data.senha_temporaria;
      expect(temporary).toBeTruthy();
      const first=await login(other.email,temporary);
      expect(first.data.trocar_senha).toBe(true);
      expect(first.data.access_token).toBeUndefined();
      const next=secret();
      expect((await post('auth/internal/password',{email:other.email,senha:temporary,nova:next})).http).toBe(200);
      expect((await login(other.email,next)).http).toBe(200);
      expect((await login(other.email,temporary)).http).toBe(401);
      const nova=secret();
      expect((await post('auth/internal/password',{email,senha,nova})).http).toBe(200);
      expect((await post('internal/users',other,token)).http).toBe(401);
      const current=await login(email,nova);
      expect(current.http).toBe(200);
      await post('auth/internal/forgot',{email});
      await post('auth/internal/forgot',{email});
      expect(send).toHaveBeenCalledTimes(1);
      const code=send.mock.calls[0][1].split('#adm-reset=')[1];
      const last=secret();
      expect((await post('auth/internal/password',{code,nova:last})).http).toBe(200);
      expect((await post('auth/internal/password',{code,nova:secret()})).http).toBe(400);
      expect((await post('internal/users',other,current.data.access_token)).http).toBe(401);
      expect((await login(email,last)).http).toBe(200);
    }finally{
      server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
      send.mockRestore();process.env=saved;
    }
  });
},30000);
