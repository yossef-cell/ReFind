import {
  AssetType,
  ClaimStatus,
  FileScanStatus,
  MatchStatus,
  NotificationType,
  ReportStatus,
  ReportType,
  UserRole,
} from './enums.js';

export interface ApplicationUser {
  id: string;
  userName: string;
  email: string;
  fullName: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
  isActive: boolean;
}

export interface Category {
  id: string;
  name: string;
  description: string;
  parentCategoryId?: string;
  isActive: boolean;
}

export interface Report {
  id: string;
  userId: string;
  categoryId: string;
  type: ReportType;
  assetType: AssetType;
  title: string;
  description: string;
  eventDate?: string;
  locationText?: string;
  createdAt: string;
  updatedAt: string;
  status: ReportStatus;
}

export interface PhysicalAssetDetails {
  reportId: string;
  brand?: string;
  model?: string;
  color?: string;
  serialNumber?: string;
  distinguishingMarks?: string;
}

export interface DigitalAssetDetails {
  reportId: string;
  fileName?: string;
  fileExtension?: string;
  technology?: string;
  projectType?: string;
  repositoryUrl?: string;
  additionalMetadata?: string;
}

export interface StoredFile {
  id: string;
  uploadedByUserId: string;
  originalFileName: string;
  storageKey: string;
  contentType: string;
  fileSize: number;
  fileScanStatus: FileScanStatus;
  uploadedAt: string;
}

export interface ReportAttachment {
  id: string;
  reportId: string;
  storedFileId: string;
  createdAt: string;
}

export interface MatchFactors {
  titleSimilarity: number;
  descriptionSimilarity: number;
  categoryMatch: boolean;
  assetSpecificScore: number;
  matchedFields: string[];
  locationSimilarity: number;
}

export interface MatchSuggestion {
  id: string;
  sourceReportId: string; // Lost report
  candidateReportId: string; // Found report
  relevanceScore: number;
  modelVersion: string;
  matchStatus: MatchStatus;
  generatedAt: string;
  factorsJson: string;
}

export interface Claim {
  id: string;
  foundReportId: string;
  lostReportId?: string;
  claimantUserId: string;
  reviewedByUserId?: string;
  description: string;
  claimStatus: ClaimStatus;
  submittedAt: string;
  reviewedAt?: string;
  completedAt?: string;
}

export interface ClaimEvidence {
  id: string;
  claimId: string;
  storedFileId: string;
  description?: string;
  uploadedAt: string;
}

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  notificationType: NotificationType;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  userId?: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: string;
  createdAt: string;
}

export interface ReportFlag {
  id: string;
  reportId: string;
  reportedByUserId: string;
  reason: string;
  status: 'Open' | 'Resolved' | 'Dismissed';
  resolvedByUserId?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface MatchFeedback {
  id: string;
  suggestionId: string;
  userId: string;
  isHelpful: boolean;
  comment?: string;
  createdAt: string;
}

export interface NotificationPreferences {
  userId: string;
  matchFoundEnabled: boolean;
  claimUpdateEnabled: boolean;
  reportUpdateEnabled: boolean;
  systemEnabled: boolean;
}

