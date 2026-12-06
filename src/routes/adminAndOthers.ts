import crypto from 'node:crypto';
import { Router } from 'express';
import { store } from '../data/store.js';
import { ClaimStatus, ReportStatus, UserRole } from '../domain/enums.js';
import {
  AuthenticatedRequest,
  requireAuth,
  requireRoles,
  setFlash,
  verifyCsrf,
} from '../middleware/auth.js';
import {
  auditService,
  claimService,
  fileStorageService,
  notificationService,
} from '../services/implementations.js';

export const reviewRouter = Router();
reviewRouter.use(requireRoles(UserRole.Reviewer, UserRole.Administrator));

reviewRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const filterStatus = Object.values(ClaimStatus).includes(req.query.status as ClaimStatus)
    ? (req.query.status as ClaimStatus)
    : undefined;

  const result = await claimService.listClaims({
    statuses: filterStatus ? [filterStatus] : undefined,
    page,
    pageSize: 10,
  });

  const openFlags = Array.from(store.reportFlags.values())
    .filter((f) => f.status === 'Open')
    .map((flag) => {
      const report = store.reports.get(flag.reportId);
      const reporter = store.users.get(flag.reportedByUserId);
      return {
        flag,
        reportTitle: report?.title ?? 'Unknown Report',
        reportStatus: report?.status ?? ReportStatus.Active,
        flaggedBy: reporter?.fullName || reporter?.userName || 'Member',
      };
    });

  res.render('review/queue', {
    title: 'Reviewer Claim & Moderation Queue',
    result,
    openFlags,
    filterStatus: filterStatus || '',
    ClaimStatus,
  });
});

reviewRouter.post('/flags/:id/resolve', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const flag = store.reportFlags.get(String(req.params.id));
  const action = String(req.body.action || 'dismiss');
  if (!flag) {
    setFlash(req, res, 'danger', 'Flag not found.');
    return res.redirect('/review');
  }
  const report = store.reports.get(flag.reportId);
  if (action === 'hide' && report) {
    report.status = ReportStatus.Hidden;
    report.updatedAt = new Date().toISOString();
    flag.status = 'Resolved';
    await auditService.log(
      req.currentUser!.id,
      'ReportModeratedHidden',
      'Report',
      report.id,
      `Hidden via flag ${flag.id}: ${flag.reason}`,
    );
    setFlash(req, res, 'warning', 'Report hidden and flag resolved.');
  } else {
    flag.status = 'Dismissed';
    await auditService.log(req.currentUser!.id, 'ReportFlagDismissed', 'ReportFlag', flag.id);
    setFlash(req, res, 'info', 'Flag dismissed.');
  }
  flag.resolvedByUserId = req.currentUser!.id;
  flag.resolvedAt = new Date().toISOString();
  res.redirect('/review');
});

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

notificationsRouter.get('/', async (req: AuthenticatedRequest, res) => {
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const result = await notificationService.getUserNotifications(req.currentUser!.id, page, 12);
  const prefs = notificationService.getPreferences(req.currentUser!.id);
  res.render('notifications/index', {
    title: 'Notifications',
    result,
    prefs,
  });
});

notificationsRouter.post('/preferences', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const userId = req.currentUser!.id;
  store.notificationPreferences.set(userId, {
    userId,
    matchFoundEnabled: req.body.matchFoundEnabled === 'on',
    claimUpdateEnabled: req.body.claimUpdateEnabled === 'on',
    reportUpdateEnabled: req.body.reportUpdateEnabled === 'on',
    systemEnabled: req.body.systemEnabled === 'on',
  });
  await auditService.log(userId, 'NotificationPreferencesUpdated', 'ApplicationUser', userId);
  setFlash(req, res, 'success', 'Notification preferences saved.');
  res.redirect('/notifications');
});

notificationsRouter.post('/:id/read', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  await notificationService.markAsRead(String(req.params.id), req.currentUser!.id);
  res.redirect('/notifications');
});

notificationsRouter.post('/read-all', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  await notificationService.markAllAsRead(req.currentUser!.id);
  setFlash(req, res, 'info', 'All notifications marked as read.');
  res.redirect('/notifications');
});

export const adminRouter = Router();
adminRouter.use(requireRoles(UserRole.Administrator));

adminRouter.get('/audit', async (req: AuthenticatedRequest, res) => {
  const page = Math.max(1, Number(req.query.page || 1) || 1);
  const logs = await auditService.getLogs(page, 20);
  const categories = Array.from(store.categories.values());
  const categoryNameMap = new Map(categories.map((c) => [c.id, c.name]));
  const users = Array.from(store.users.values()).map((u) => ({
    id: u.id,
    fullName: u.fullName,
    userName: u.userName,
    email: u.email,
    role: u.role,
    isActive: u.isActive,
    createdAt: u.createdAt,
  }));
  const matchIssues = Array.from(store.matchFeedbacks.values())
    .filter((fb) => !fb.isHelpful)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 15)
    .map((fb) => {
      const suggestion = store.matchSuggestions.get(fb.suggestionId);
      const lost = suggestion ? store.reports.get(suggestion.sourceReportId) : undefined;
      const found = suggestion ? store.reports.get(suggestion.candidateReportId) : undefined;
      return {
        fb,
        lostTitle: lost?.title ?? 'Unknown Lost Report',
        foundTitle: found?.title ?? 'Unknown Found Report',
      };
    });

  res.render('admin/audit', {
    title: 'Audit Logs & Administration',
    logs,
    categories,
    categoryNameMap,
    users,
    matchIssues,
    UserRole,
    stats: {
      users: store.users.size,
      reports: store.reports.size,
      claims: store.claims.size,
      suggestions: store.matchSuggestions.size,
      openFlags: Array.from(store.reportFlags.values()).filter((f) => f.status === 'Open').length,
    },
  });
});

adminRouter.post('/categories', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  const parentCategoryId = String(req.body.parentCategoryId || '').trim() || undefined;
  if (!name) {
    setFlash(req, res, 'danger', 'Category name is required.');
    return res.redirect('/admin/audit');
  }
  const id = crypto.randomUUID();
  store.categories.set(id, { id, name, description, parentCategoryId, isActive: true });
  await auditService.log(
    req.currentUser!.id,
    parentCategoryId ? 'SubCategoryCreated' : 'CategoryCreated',
    'Category',
    id,
    `Created category ${name}`,
  );
  setFlash(req, res, 'success', `Category "${name}" created.`);
  res.redirect('/admin/audit');
});

adminRouter.post('/users/:id/toggle-active', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const target = store.users.get(String(req.params.id));
  if (!target) {
    setFlash(req, res, 'danger', 'User not found.');
    return res.redirect('/admin/audit');
  }
  if (target.id === req.currentUser!.id) {
    setFlash(req, res, 'danger', 'You cannot deactivate your own active admin account from here.');
    return res.redirect('/admin/audit');
  }
  target.isActive = !target.isActive;
  if (!target.isActive) {
    for (const [sid, sess] of store.sessions.entries()) {
      if (sess.userId === target.id) store.sessions.delete(sid);
    }
  }
  await auditService.log(
    req.currentUser!.id,
    target.isActive ? 'UserActivated' : 'UserDeactivated',
    'ApplicationUser',
    target.id,
    `User ${target.userName} set to isActive=${target.isActive}`,
  );
  setFlash(req, res, 'info', `Account "${target.fullName}" is now ${target.isActive ? 'Active' : 'Deactivated'}.`);
  res.redirect('/admin/audit');
});

adminRouter.post('/users/:id/role', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const target = store.users.get(String(req.params.id));
  const newRole = req.body.role as UserRole;
  if (!target || !Object.values(UserRole).includes(newRole)) {
    setFlash(req, res, 'danger', 'Invalid user or role.');
    return res.redirect('/admin/audit');
  }
  const prevRole = target.role;
  target.role = newRole;
  await auditService.log(
    req.currentUser!.id,
    'UserRoleChanged',
    'ApplicationUser',
    target.id,
    `Role changed from ${prevRole} to ${newRole}`,
  );
  setFlash(req, res, 'success', `Updated role for "${target.fullName}" to ${newRole}.`);
  res.redirect('/admin/audit');
});

export const filesRouter = Router();
filesRouter.use(requireAuth);

filesRouter.get('/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const result = await fileStorageService.getFile(String(req.params.id), req.currentUser!.id);
    if (!result) {
      return res.status(404).render('error', {
        title: 'File Not Found',
        statusCode: 404,
        message: 'Requested file does not exist.',
      });
    }
    const safeInlineImages = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
    ]);
    const isInlineImage =
      req.query.inline === '1' && safeInlineImages.has(result.file.contentType);

    res.setHeader('Content-Type', result.file.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${isInlineImage ? 'inline' : 'attachment'}; filename="${result.file.originalFileName.replace(/"/g, '')}"`,
    );
    return res.send(result.buffer);
  } catch (err: any) {
    return res.status(403).render('error', {
      title: 'Access Denied',
      statusCode: 403,
      message: err?.message || 'Not authorized to download this file.',
    });
  }
});
