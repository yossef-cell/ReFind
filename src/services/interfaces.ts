import {
  AuditLog,
  Claim,
  ClaimEvidence,
  DigitalAssetDetails,
  MatchSuggestion,
  Notification,
  PhysicalAssetDetails,
  Report,
  ReportAttachment,
  StoredFile,
} from '../domain/entities.js';
import {
  AssetType,
  ClaimStatus,
  MatchStatus,
  NotificationType,
  ReportStatus,
  ReportType,
} from '../domain/enums.js';

export interface PaginatedResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface CreateReportInput {
  userId: string;
  categoryId: string;
  type: ReportType;
  assetType: AssetType;
  title: string;
  description: string;
  eventDate?: string;
  locationText?: string;
  physicalDetails?: Omit<PhysicalAssetDetails, 'reportId'>;
  digitalDetails?: Omit<DigitalAssetDetails, 'reportId'>;
}

export interface UpdateReportInput {
  categoryId?: string;
  title?: string;
  description?: string;
  eventDate?: string;
  locationText?: string;
  status?: ReportStatus;
  physicalDetails?: Omit<PhysicalAssetDetails, 'reportId'>;
  digitalDetails?: Omit<DigitalAssetDetails, 'reportId'>;
}

export interface SearchReportsInput {
  query?: string;
  type?: ReportType;
  assetType?: AssetType;
  categoryId?: string;
  status?: ReportStatus;
  userId?: string;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: 'newest' | 'oldest' | 'title_asc' | 'title_desc';
  includeHidden?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ReportDetailsView {
  report: Report;
  categoryName: string;
  reporterDisplayName: string;
  physicalDetails?: PhysicalAssetDetails;
  digitalDetails?: DigitalAssetDetails;
  attachments: Array<{ attachment: ReportAttachment; file: StoredFile }>;
}

export interface IReportService {
  createReport(input: CreateReportInput): Promise<Report>;
  updateReport(reportId: string, actorUserId: string, input: UpdateReportInput): Promise<Report>;
  getReport(reportId: string): Promise<ReportDetailsView | null>;
  searchReports(input: SearchReportsInput): Promise<PaginatedResult<ReportDetailsView>>;
  deleteReport(reportId: string, actorUserId: string): Promise<void>;
}

export interface MatchSuggestionView {
  suggestion: MatchSuggestion;
  candidateReport: ReportDetailsView;
  sourceReport: ReportDetailsView;
}

export interface IMatchingService {
  generateMatches(reportId: string): Promise<MatchSuggestion[]>;
  getSuggestions(lostReportId: string): Promise<MatchSuggestionView[]>;
  updateMatchStatus(
    suggestionId: string,
    actorUserId: string,
    status: MatchStatus,
  ): Promise<MatchSuggestion>;
}

export interface SubmitClaimInput {
  foundReportId: string;
  lostReportId?: string;
  claimantUserId: string;
  description: string;
}

export interface ReviewClaimInput {
  claimId: string;
  reviewerUserId: string;
  newStatus: ClaimStatus;
  reviewNote?: string;
}

export interface ClaimDetailsView {
  claim: Claim;
  foundReport: ReportDetailsView;
  lostReport?: ReportDetailsView;
  claimantDisplayName: string;
  reviewerDisplayName?: string;
  evidences: Array<{ evidence: ClaimEvidence; file: StoredFile }>;
}

export interface IClaimService {
  submitClaim(input: SubmitClaimInput): Promise<Claim>;
  reviewClaim(input: ReviewClaimInput): Promise<Claim>;
  completeClaim(claimId: string, reviewerUserId: string): Promise<Claim>;
  cancelClaim(claimId: string, actorUserId: string): Promise<Claim>;
  addEvidence(
    claimId: string,
    uploadedByUserId: string,
    storedFileId: string,
    description?: string,
  ): Promise<ClaimEvidence>;
  getClaim(claimId: string): Promise<ClaimDetailsView | null>;
  listClaims(options: {
    claimantUserId?: string;
    statuses?: ClaimStatus[];
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<ClaimDetailsView>>;
}

export interface IFileStorageService {
  uploadFile(
    uploadedByUserId: string,
    originalFileName: string,
    contentType: string,
    buffer: Buffer,
  ): Promise<StoredFile>;
  deleteFile(storedFileId: string, actorUserId: string): Promise<void>;
  getFile(
    storedFileId: string,
    requestingUserId: string,
  ): Promise<{ file: StoredFile; buffer: Buffer } | null>;
}

export interface INotificationService {
  createNotification(
    userId: string,
    title: string,
    message: string,
    type: NotificationType,
  ): Promise<Notification>;
  getUserNotifications(
    userId: string,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<Notification>>;
  getUnreadCount(userId: string): Promise<number>;
  markAsRead(notificationId: string, userId: string): Promise<void>;
  markAllAsRead(userId: string): Promise<void>;
}

export interface IAuditService {
  log(
    userId: string | undefined,
    action: string,
    entityType: string,
    entityId: string,
    details?: string,
  ): Promise<AuditLog>;
  getLogs(page?: number, pageSize?: number): Promise<PaginatedResult<AuditLog & { actorDisplayName: string }>>;
}
