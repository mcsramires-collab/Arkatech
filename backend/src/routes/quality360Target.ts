import { timingSafeEqual } from 'crypto';
import { Router } from 'express';
import { dbStore } from '../services/dbStore';

export function quality360Stage(): boolean {
  return process.env.QUALITY360_HOMOLOGATION === 'true' &&
    (process.env.QUALITY360_TARGET_KEY || '').length >= 32 &&
    process.env.TELEGRAM_ENV === 'teste' &&
    !dbStore.tenants.some(t => t.role === 'TRANSPORTADOR' && t.ambiente !== 'teste');
}

export const quality360Target = Router();
quality360Target.get('/quality360-target', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const key = Buffer.from(process.env.QUALITY360_TARGET_KEY || '');
  const supplied = Buffer.from(req.get('x-quality360-target-key') || '');
  if (!quality360Stage() || key.length !== supplied.length || !timingSafeEqual(key, supplied)) {
    return res.sendStatus(404);
  }
  return res.json({ protocol: 1, environment: 'teste', isolated: true });
});
