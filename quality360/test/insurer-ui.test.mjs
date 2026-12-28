import test from 'node:test';
import assert from 'node:assert/strict';
import {config} from '../src/config.mjs';
import {plan,catalog} from '../src/catalog.mjs';
import {validateInsurerTask} from '../src/insurer-browser.mjs';
import {validateCargoTask} from '../src/browser-actions.mjs';
import {scheduleSlot} from '../src/worker.mjs';
import {suite} from '../src/scenarios.mjs';
const c=config({QUALITY_INSURER_PORTAL_URL:'https://insurer.example/',QUALITY_PORTAL_URL:'https://cargo.example',QUALITY_API_URL:'https://api.example'});
const anchor={id:'tenant_00000012345678_123456789',cnpj:'00000012345678',name:'Q360 HML abc-123'};
const creds={insurerPortal:c.insurerPortal,email:'qa@example.test',password:'test-only',anchor};
test('origem do portal corporativo HTTPS e independente; variável opcional',()=>{
 assert.equal(c.insurerPortal,'https://insurer.example');
 assert.equal(config({}).insurerPortal,'');
 assert.throws(()=>config({QUALITY_INSURER_PORTAL_URL:'http://insurer.example'}));
 assert.throws(()=>config({QUALITY_INSURER_PORTAL_URL:'https://insurer.example/login'}));
 validateInsurerTask(c,{kind:'insurer-smoke',insurerPortal:c.insurerPortal});
 assert.throws(()=>validateInsurerTask(c,{kind:'insurer-smoke',insurerPortal:c.portal}));
});
test('mutações da UI exigem âncora sintética e ações tipadas',()=>{
 validateInsurerTask(c,{...creds,kind:'insurer-channel',blocked:true});
 for(const bad of [{...anchor,id:'tenant_real'},{...anchor,cnpj:'12345678901234'},{...anchor,name:'Cliente real'},{...anchor,id:'tenant_00000012345679_123456789'}])
   assert.throws(()=>validateInsurerTask(c,{...creds,anchor:bad,kind:'insurer-channel',blocked:true}));
 assert.throws(()=>validateInsurerTask(c,{...creds,kind:'insurer-channel',blocked:'true'}));
 assert.throws(()=>validateInsurerTask(c,{...creds,kind:'navigate'}));
 assert.throws(()=>validateInsurerTask(c,{...creds,kind:'insurer-create',fixture:{...anchor,email:'qa@example.test'}}));
});
test('consulta Cargo usa somente credencial sintética e chave fiscal exata',()=>{
 const t={kind:'cargo-report',email:'q@example.test',password:'Q360!test',key:'1'.repeat(44),document:'123'};
 validateCargoTask(t);assert.throws(()=>validateCargoTask({...t,password:'admin'}));assert.throws(()=>validateCargoTask({...t,key:'abc'}));
 assert.throws(()=>validateCargoTask({...t,kind:'cargo-refusal'}));
 validateCargoTask({...t,kind:'cargo-refusal',reason:'Limite excedido'});
});
test('catálogo novo tem handlers e seleção por persona, smoke antigo intacto',()=>{
 assert.equal(catalog.length,29);
 const {handlers}=suite(c,'test-run','.',()=>{});
 for(const item of catalog)assert.equal(typeof handlers[item.id],'function',item.id);
 assert.deepEqual(plan('smoke seguradora'),['health','insurer-smoke']);
 assert.deepEqual(plan('smoke'),['health','portal']);
 assert(plan('seguradora suspender apólice').includes('insurer-suspension'));
 const sun=new Date('2027-01-03T06:03:00Z');assert(!scheduleSlot(sun).ids.includes('insurer-create'));assert(scheduleSlot(sun,true).ids.includes('insurer-create'));
});
