import { dbStore } from '../services/dbStore';
import { processRcvPublications } from '../services/rcvPublicationService';
import { RCVReplicationService } from '../services/rcvReplicationService';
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

router.post('/process-deliveries', async (req,res) => {
  const limit=Math.max(1,Math.min(100,Number(req.body?.limit)||20));
  const recovered=RCVReplicationService.recoverDue(limit);
  const tripsRecovered=RCVTripService.recoverAcceptedTrips(limit);
  const publications=await processRcvPublications(dbStore,limit);
  return res.json({status:'sucesso',replication_recovered:recovered,trips_recovered:tripsRecovered,...publications});
});
router.get('/deliveries', (_req,res)=>{
  return res.json({status:'sucesso',deliveries:dbStore.rcvPublications.map(({payload,...p})=>p)});
});
export default router;

