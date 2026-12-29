import { timingSafeEqual } from 'crypto';
import { Router } from 'express';
import { dbStore } from '../services/dbStore';

export type Quality360Issue='HOMOLOGATION_DISABLED'|'TARGET_KEY_INVALID'|'TELEGRAM_ENV_NOT_TEST'|'NON_TEST_TRANSPORTERS';
export function quality360Issue():Quality360Issue|undefined {
  if(process.env.QUALITY360_HOMOLOGATION!=='true')return 'HOMOLOGATION_DISABLED';
  if((process.env.QUALITY360_TARGET_KEY||'').length<32)return 'TARGET_KEY_INVALID';
  if(process.env.TELEGRAM_ENV!=='teste')return 'TELEGRAM_ENV_NOT_TEST';
  if(dbStore.tenants.some(t=>t.role==='TRANSPORTADOR'&&t.ambiente!=='teste'))return 'NON_TEST_TRANSPORTERS';
}
export function quality360Stage():boolean{return !quality360Issue()}
export const quality360Target=Router();
quality360Target.get('/quality360-target',(req,res)=>{
  res.set('Cache-Control','no-store');
  const key=Buffer.from(process.env.QUALITY360_TARGET_KEY||''),supplied=Buffer.from(req.get('x-quality360-target-key')||'');
  // No diagnosis or data disclosure without the dedicated shared secret.
  if(key.length<32||key.length!==supplied.length||!timingSafeEqual(key,supplied))return res.sendStatus(404);
  const code=quality360Issue();
  if(code)return res.status(409).json({protocol:1,isolated:false,code});
  return res.json({protocol:1,environment:'teste',isolated:true});
});
