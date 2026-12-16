import { Router } from 'express';
import { RCVTripService } from '../services/rcvTripService';

const router = Router();

router.post('/refresh-publication', (req, res) => {
  const at = req.body?.at !== undefined ? String(req.body.at) : undefined;
  try {
    const result = RCVTripService.refreshAllPublication(at);
    return res.json({ status: 'sucesso', ...result });
  } catch (error) {
    return res.status(400).json({
      status: 'erro',
      mensagem: error instanceof Error ? error.message : 'Instante inválido.'
    });
  }
});

export default router;
