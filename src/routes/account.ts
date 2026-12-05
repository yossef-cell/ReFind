import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { store } from '../data/store.js';
import { ApplicationUser } from '../domain/entities.js';
import { UserRole } from '../domain/enums.js';
import {
  AuthenticatedRequest,
  createSessionForUser,
  requireAuth,
  setCookieOptions,
  setFlash,
  verifyCsrf,
} from '../middleware/auth.js';
import { auditService } from '../services/implementations.js';

export const accountRouter = Router();

function safeReturnUrl(raw?: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/reports';
  return raw;
}

accountRouter.get('/login', (req: AuthenticatedRequest, res) => {
  if (req.currentUser) return res.redirect('/reports');
  res.render('account/login', {
    title: 'Sign In',
    returnUrl: safeReturnUrl(typeof req.query.returnUrl === 'string' ? req.query.returnUrl : undefined),
    error: null,
  });
});

accountRouter.post('/login', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const emailOrUser = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const returnUrl = safeReturnUrl(req.body.returnUrl);

  const user = Array.from(store.users.values()).find(
    (u) => u.email.toLowerCase() === emailOrUser || u.userName.toLowerCase() === emailOrUser,
  );

  if (!user || !user.isActive || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).render('account/login', {
      title: 'Sign In',
      returnUrl,
      error: 'Invalid email/username or password.',
    });
  }

  createSessionForUser(req, res, user);
  await auditService.log(user.id, 'UserLoggedIn', 'ApplicationUser', user.id);
  setFlash(req, res, 'success', `Welcome back, ${user.fullName}.`);
  return res.redirect(returnUrl);
});

accountRouter.get('/register', (req: AuthenticatedRequest, res) => {
  if (req.currentUser) return res.redirect('/reports');
  res.render('account/register', { title: 'Register', error: null, form: {} });
});

accountRouter.post('/register', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const fullName = String(req.body.fullName || '').trim();
  const userName = String(req.body.userName || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const confirmPassword = String(req.body.confirmPassword || '');

  if (!fullName || !userName || !email || !password) {
    return res.status(400).render('account/register', {
      title: 'Register',
      error: 'All fields are required.',
      form: { fullName, userName, email },
    });
  }
  if (password.length < 8) {
    return res.status(400).render('account/register', {
      title: 'Register',
      error: 'Password must be at least 8 characters.',
      form: { fullName, userName, email },
    });
  }
  if (password !== confirmPassword) {
    return res.status(400).render('account/register', {
      title: 'Register',
      error: 'Passwords do not match.',
      form: { fullName, userName, email },
    });
  }

  const duplicate = Array.from(store.users.values()).find(
    (u) => u.email.toLowerCase() === email || u.userName.toLowerCase() === userName.toLowerCase(),
  );
  if (duplicate) {
    return res.status(409).render('account/register', {
      title: 'Register',
      error: 'An account with that email or username already exists.',
      form: { fullName, userName, email },
    });
  }

  const user: ApplicationUser = {
    id: crypto.randomUUID(),
    fullName,
    userName,
    email,
    passwordHash: await bcrypt.hash(password, 10),
    role: UserRole.RegisteredUser,
    createdAt: new Date().toISOString(),
    isActive: true,
  };
  store.users.set(user.id, user);

  createSessionForUser(req, res, user);
  await auditService.log(user.id, 'UserRegistered', 'ApplicationUser', user.id);
  setFlash(req, res, 'success', 'Account created! You can now submit and search reports.');
  return res.redirect('/reports');
});

accountRouter.get('/forgot-password', (req, res) => {
  res.render('account/forgot-password', {
    title: 'Forgot Password',
    submitted: false,
    resetLink: null,
  });
});

accountRouter.post('/forgot-password', verifyCsrf, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = Array.from(store.users.values()).find((u) => u.email.toLowerCase() === email);
  let resetLink: string | null = null;
  if (user) {
    const token = crypto.randomBytes(20).toString('hex');
    store.passwordResetTokens.set(token, {
      userId: user.id,
      expiresAt: Date.now() + 30 * 60 * 1000,
    });
    resetLink = `/account/reset-password?token=${token}`;
    await auditService.log(user.id, 'PasswordResetRequested', 'ApplicationUser', user.id);
  }
  res.render('account/forgot-password', {
    title: 'Forgot Password',
    submitted: true,
    resetLink,
  });
});

accountRouter.get('/reset-password', (req, res) => {
  const token = String(req.query.token || '');
  res.render('account/reset-password', { title: 'Reset Password', token, error: null });
});

accountRouter.post('/reset-password', verifyCsrf, async (req, res) => {
  const token = String(req.body.token || '');
  const password = String(req.body.password || '');
  const confirmPassword = String(req.body.confirmPassword || '');
  const record = store.passwordResetTokens.get(token);

  if (!record || record.expiresAt < Date.now()) {
    return res.status(400).render('account/reset-password', {
      title: 'Reset Password',
      token,
      error: 'Invalid or expired reset token.',
    });
  }
  if (password.length < 8 || password !== confirmPassword) {
    return res.status(400).render('account/reset-password', {
      title: 'Reset Password',
      token,
      error: 'Passwords must match and be at least 8 characters.',
    });
  }

  const user = store.users.get(record.userId);
  if (user) {
    user.passwordHash = await bcrypt.hash(password, 10);
    store.passwordResetTokens.delete(token);
    await auditService.log(user.id, 'PasswordResetCompleted', 'ApplicationUser', user.id);
  }
  setFlash(req, res, 'success', 'Password updated. Please sign in with your new password.');
  res.redirect('/account/login');
});

accountRouter.post('/logout', verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const sid = req.cookies?.refind_sid;
  if (sid) store.sessions.delete(sid);
  if (req.currentUser) {
    await auditService.log(req.currentUser.id, 'UserLoggedOut', 'ApplicationUser', req.currentUser.id);
  }
  res.clearCookie('refind_sid', setCookieOptions(req));
  res.redirect('/');
});

accountRouter.get('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  res.render('account/profile', {
    title: 'My Profile',
    user: req.currentUser!,
    error: null,
  });
});

accountRouter.post('/profile', requireAuth, verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const user = req.currentUser!;
  const fullName = String(req.body.fullName || '').trim();
  const userName = String(req.body.userName || '').trim();
  const newPassword = String(req.body.newPassword || '');

  if (!fullName || !userName) {
    return res.status(400).render('account/profile', {
      title: 'My Profile',
      user,
      error: 'Full name and username are required.',
    });
  }

  const duplicate = Array.from(store.users.values()).find(
    (u) => u.id !== user.id && u.userName.toLowerCase() === userName.toLowerCase(),
  );
  if (duplicate) {
    return res.status(409).render('account/profile', {
      title: 'My Profile',
      user,
      error: 'That username is already taken.',
    });
  }

  if (newPassword && newPassword.length < 8) {
    return res.status(400).render('account/profile', {
      title: 'My Profile',
      user,
      error: 'New password must be at least 8 characters.',
    });
  }

  user.fullName = fullName;
  user.userName = userName;
  if (newPassword) {
    user.passwordHash = await bcrypt.hash(newPassword, 10);
  }
  await auditService.log(user.id, 'ProfileUpdated', 'ApplicationUser', user.id);
  setFlash(req, res, 'success', 'Profile updated successfully.');
  res.redirect('/account/profile');
});

accountRouter.post('/deactivate', requireAuth, verifyCsrf, async (req: AuthenticatedRequest, res) => {
  const user = req.currentUser!;
  user.isActive = false;
  const sid = req.cookies?.refind_sid;
  if (sid) store.sessions.delete(sid);
  await auditService.log(user.id, 'AccountDeactivated', 'ApplicationUser', user.id, 'Self-deactivated');
  res.clearCookie('refind_sid', setCookieOptions(req));
  setFlash(req, res, 'info', 'Your account has been deactivated.');
  res.redirect('/');
});
