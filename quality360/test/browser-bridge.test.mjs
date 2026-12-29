import test from 'node:test';
import assert from 'node:assert/strict';
import {BrowserBridge} from '../src/browser-bridge.mjs';
import {Blocked,Failure} from '../src/config.mjs';
const png=Buffer.from([137,80,78,71,13,10,26,10,0]);
test('browser task claimed once; mismatched ID, invalid evidence and unknown error rejected',async()=>{
  const b=new BrowserBridge(1000),result=b.submit({kind:'portal'});
  const t=b.claim();
  assert.equal(t.kind,'portal');assert.equal(b.claim(),null);
  assert.equal(b.complete({id:'wrong',status:'ok',png:png.toString('base64')}),false);
  assert.equal(b.complete({id:t.id,status:'ok',png:'bad'}),false);
  assert.equal(b.complete({id:t.id,status:'error',code:'unknown'}),false);
  assert.equal(b.complete({id:t.id,status:'ok',png:png.toString('base64')}),true);
  assert.deepEqual(await result,png);assert.equal(b.complete({id:t.id,status:'ok',png:png.toString('base64')}),false);
});
test('browser sandbox failure remains BLOCKED, unclaimed timeout BLOCKED and claimed timeout FAIL',async()=>{
  const b=new BrowserBridge(30);
  let r=b.submit({kind:'portal'});let t=b.claim();
  b.complete({id:t.id,status:'error',code:'sandbox'});await assert.rejects(r,Blocked);
  r=b.submit({kind:'portal'});await assert.rejects(r,Blocked);
  r=b.submit({kind:'activation'});b.claim();await assert.rejects(r,Failure);
});
test('activation stage errors are accepted by the remote bridge and do not expose raw browser errors',async()=>{
  const b=new BrowserBridge(1000);
  for(const [code,expected] of [
    ['activation_page',/página do convite/],['activation_identity',/destinatário sintético/],
    ['activation_fields',/campos de nova senha/],['activation_terms',/Termo de Uso/],
    ['activation_submit',/envio da ficha/],['activation_login',/login do segurado/]
  ]){
    const r=b.submit({kind:'activation'}),t=b.claim();
    assert.equal(b.complete({id:t.id,status:'error',code}),true);
    await assert.rejects(r,e=>e instanceof Failure&&expected.test(e.message));
  }
});

test('wizard distinguishes manual transition, missing field, lost value and rejected validation',async()=>{
  const b=new BrowserBridge(1000);
  for(const [code,expected] of [
    ['insurer_import_transition',/tela Identificação/],
    ['insurer_cnpj_missing',/ausente, duplicado/],
    ['insurer_cnpj_value',/não reteve/],
    ['insurer_cnpj_blocked',/Continuar bloqueado/]
  ]){
    const r=b.submit({kind:'insurer-create'}),t=b.claim();
    assert.equal(b.complete({id:t.id,status:'error',code}),true);
    await assert.rejects(r,e=>e instanceof Failure&&expected.test(e.message));
  }
});
