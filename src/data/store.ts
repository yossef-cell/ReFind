import {
  ApplicationUser,
  AuditLog,
  Category,
  Claim,
  ClaimEvidence,
  DigitalAssetDetails,
  MatchFeedback,
  MatchSuggestion,
  Notification,
  NotificationPreferences,
  PhysicalAssetDetails,
  Report,
  ReportAttachment,
  ReportFlag,
  StoredFile,
} from '../domain/entities.js';

export interface SessionRecord {
  id: string;
  userId: string;
  csrfToken: string;
  createdAt: string;
}

export class InMemoryStore {
  public readonly users = new Map<string, ApplicationUser>();
  public readonly categories = new Map<string, Category>();
  public readonly reports = new Map<string, Report>();
  public readonly physicalDetails = new Map<string, PhysicalAssetDetails>();
  public readonly digitalDetails = new Map<string, DigitalAssetDetails>();
  public readonly storedFiles = new Map<string, StoredFile>();
  public readonly fileBlobs = new Map<string, Buffer>();
  public readonly reportAttachments = new Map<string, ReportAttachment>();
  public readonly matchSuggestions = new Map<string, MatchSuggestion>();
  public readonly matchFeedbacks = new Map<string, MatchFeedback>();
  public readonly reportFlags = new Map<string, ReportFlag>();
  public readonly claims = new Map<string, Claim>();
  public readonly claimEvidences = new Map<string, ClaimEvidence>();
  public readonly notifications = new Map<string, Notification>();
  public readonly notificationPreferences = new Map<string, NotificationPreferences>();
  public readonly auditLogs = new Map<string, AuditLog>();
  public readonly sessions = new Map<string, SessionRecord>();
  public readonly passwordResetTokens = new Map<string, { userId: string; expiresAt: number }>();
}

export const store = new InMemoryStore();
