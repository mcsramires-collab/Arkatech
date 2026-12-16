import { Router } from 'express';
import portalContract from '../contracts/portal-contract.v1.json';

const router = Router();

router.get('/portal-v1', (_req, res) => {
  return res.json(portalContract);
});

export default router;
