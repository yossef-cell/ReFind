import { Router } from 'express';
import multer from 'multer';
import { store } from '../data/store.js';
import { ClaimStatus, ReportStatus, ReportType, UserRole } from '../domain/enums.js';
import {
  AuthenticatedRequest,
  requireAuth,
  requireRoles,
  setFlash,
  verifyCsrf,
} from '../middleware/auth.js';
import {
  claimService,
  fileStorageService,
  reportService,
} from '../services/implementations.js';

export const claimsRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Number(process.env.MAX_UPLOAD_SIZE_BYTES || 5 * 1024 * 1024) },
});

claimsRouter.use(requireAuth);

claimsRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const result = await claimService.listClaims({
    claimantUserId: req.currentUser!.id,
    page,
    pageSize: 10,
  });
  res.render('claims/index', {
    title: 'My Claims',
    result,
    ClaimStatus,
  });
});

claimsRouter.get('/create', async (req: AuthenticatedRequest, res) => {
  const foundReportId = String(req.query.foundReportId || '');
  const lostReportId = typeof req.query.lostReportId === 'string' ? req.query.lostReportId : '';
  const foundReport = await reportService.getReport(foundReportId);
  if (!foundReport || foundReport.report.type !== ReportType.Found) {
    return res.status(404).render('error', {
      title: 'Found Report Not Found',
      statusCode: 404,
      message: 'A valid Found report is required to submit a claim.',
    });
  }
  if (foundReport.report.userId === req.currentUser!.id) {
    return res.status(400).render('error', {
      title: 'Cannot Claim Own Report',
      statusCode: 400,
      message: 'Business rule: A user cannot claim their own Found report.',
    });
  }

  const myLostReports = Array.from(store.reports.values()).filter(
    (r) =>
      r.userId === req.currentUser!.id &&
      r.type === ReportType.Lost &&
      r.assetType === foundReport.report.assetType &&
      r.status !== ReportStatus.Closed &&
      r.status !== ReportStatus.Recovered,
  );

  res.render('claims/create', {
    title: 'Submit Ownership Claim',
    foundReport,
    myLostReports,
    selectedLostReportId: lostReportId,
    error: null,
    description: '',
  });
});

claimsRouter.post('/create', upload.single('evidenceFile'), verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const foundReportId = String(req.body.foundReportId || '');
  const lostReportId = String(req.body.lostReportId || '').trim() || undefined;
  const description = String(req.body.description || '');
  const evidenceDescription = String(req.body.evidenceDescription || '');

  try {
    const claim = await claimService.submitClaim({
      foundReportId,
      lostReportId,
      claimantUserId: req.currentUser!.id,
      description,
    });

    if (req.file) {
      const stored = await fileStorageService.uploadFile(
        req.currentUser!.id,
        req.file.originalname,
        req.file.mimetype,
        req.file.buffer,
      );
      await claimService.addEvidence(claim.id, req.currentUser!.id, stored.id, evidenceDescription);
    }

    setFlash(req, res, 'success', 'Claim submitted for human verification by a Reviewer.');
    return res.redirect(`/claims/${claim.id}`);
  } catch (err: any) {
    const foundReport = await reportService.getReport(foundReportId);
    if (!foundReport) {
      return res.status(400).render('error', {
        title: 'Invalid Claim',
        statusCode: 400,
        message: err?.message || 'Unable to submit claim.',
      });
    }
    const myLostReports = Array.from(store.reports.values()).filter(
      (r) =>
        r.userId === req.currentUser!.id &&
        r.type === ReportType.Lost &&
        r.assetType === foundReport.report.assetType,
    );
    return res.status(400).render('claims/create', {
      title: 'Submit Ownership Claim',
      foundReport,
      myLostReports,
      selectedLostReportId: lostReportId || '',
      error: err?.message || 'Unable to submit claim.',
      description,
    });
  }
});

claimsRouter.get('/:id', async (req: AuthenticatedRequest, res) => {
  const details = await claimService.getClaim(String(req.params.id));
  if (!details) {
    return res.status(404).render('error', {
      title: 'Claim Not Found',
      statusCode: 404,
      message: 'The requested claim does not exist.',
    });
  }

  const isPrivileged =
    req.currentUser!.role === UserRole.Reviewer ||
    req.currentUser!.role === UserRole.Administrator;
  const isClaimant = details.claim.claimantUserId === req.currentUser!.id;
  const isFinder = details.foundReport.report.userId === req.currentUser!.id;

  if (!isPrivileged && !isClaimant && !isFinder) {
    return res.status(403).render('error', {
      title: 'Access Denied',
      statusCode: 403,
      message: 'You are not authorized to view this claim.',
    });
  }

  res.render('claims/details', {
    title: `Claim Details`,
    details,
    isPrivileged,
    isClaimant,
    isFinder,
    ClaimStatus,
  });
});

claimsRouter.post('/:id/evidence', upload.single('evidenceFile'), verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const claimId = String(req.params.id);
  try {
    if (!req.file) throw new Error('Please choose a file to upload.');
    const stored = await fileStorageService.uploadFile(
      req.currentUser!.id,
      req.file.originalname,
      req.file.mimetype,
      req.file.buffer,
    );
    await claimService.addEvidence(
      claimId,
      req.currentUser!.id,
      stored.id,
      String(req.body.evidenceDescription || ''),
    );
    setFlash(req, res, 'success', 'Evidence uploaded.');
  } catch (err: any) {
    setFlash(req, res, 'danger', err?.message || 'Failed to upload evidence.');
  }
  res.redirect(`/claims/${claimId}`);
});

claimsRouter.post(
  '/:id/review',
  requireRoles(UserRole.Reviewer, UserRole.Administrator),
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const claimId = String(req.params.id);
    try {
      await claimService.reviewClaim({
        claimId,
        reviewerUserId: req.currentUser!.id,
        newStatus: req.body.newStatus as ClaimStatus,
        reviewNote: String(req.body.reviewNote || ''),
      });
      setFlash(req, res, 'success', `Claim updated to ${req.body.newStatus}.`);
    } catch (err: any) {
      setFlash(req, res, 'danger', err?.message || 'Could not update claim status.');
    }
    res.redirect(`/claims/${claimId}`);
  },
);

claimsRouter.post(
  '/:id/complete',
  requireRoles(UserRole.Reviewer, UserRole.Administrator),
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const claimId = String(req.params.id);
    try {
      await claimService.completeClaim(claimId, req.currentUser!.id);
      setFlash(req, res, 'success', 'Claim completed and asset confirmed as Recovered.');
    } catch (err: any) {
      setFlash(req, res, 'danger', err?.message || 'Could not complete claim.');
    }
    res.redirect(`/claims/${claimId}`);
  },
);

claimsRouter.post('/:id/cancel', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const claimId = String(req.params.id);
  try {
    await claimService.cancelClaim(claimId, req.currentUser!.id);
    setFlash(req, res, 'info', 'Claim cancelled.');
  } catch (err: any) {
    setFlash(req, res, 'danger', err?.message || 'Could not cancel claim.');
  }
  res.redirect(`/claims/${claimId}`);
});
