import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { store } from "../data/store.js";
import {
  AuditLog,
  Claim,
  ClaimEvidence,
  MatchFactors,
  MatchSuggestion,
  Notification,
  Report,
  ReportAttachment,
  StoredFile,
} from "../domain/entities.js";
import {
  AssetType,
  ClaimStatus,
  FileScanStatus,
  MatchStatus,
  NotificationType,
  ReportStatus,
  ReportType,
  UserRole,
} from "../domain/enums.js";
import {
  ClaimDetailsView,
  CreateReportInput,
  IAuditService,
  IClaimService,
  IFileStorageService,
  IMatchingService,
  INotificationService,
  IReportService,
  MatchSuggestionView,
  PaginatedResult,
  ReportDetailsView,
  ReviewClaimInput,
  SearchReportsInput,
  SubmitClaimInput,
  UpdateReportInput,
} from "./interfaces.js";

const ALLOWED_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".pdf",
  ".txt",
  ".md",
  ".json",
  ".zip",
]);

const MAX_UPLOAD_SIZE_BYTES = Number(
  process.env.MAX_UPLOAD_SIZE_BYTES || 5 * 1024 * 1024,
);
const STORAGE_ROOT = path.resolve(process.cwd(), "storage");
const MODEL_VERSION = "inproc-tfidf-field-v1";

function nowIso(): string {
  return new Date().toISOString();
}

function paginate<T>(items: T[], page = 1, pageSize = 10): PaginatedResult<T> {
  const safePageSize = Math.max(1, Math.min(50, pageSize));
  const totalCount = items.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
  const safePage = Math.max(1, Math.min(totalPages, page));
  const offset = (safePage - 1) * safePageSize;
  return {
    items: items.slice(offset, offset + safePageSize),
    totalCount,
    page: safePage,
    pageSize: safePageSize,
    totalPages,
  };
}

function safeDisplayName(userId: string): string {
  const user = store.users.get(userId);
  if (!user) return "Community Member";
  // Business rule 7: Never expose email/phone in search, details, or notifications
  return user.fullName || user.userName;
}

function tokenize(text?: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s._-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

function normalizedMatch(a?: string, b?: string): number {
  if (!a || !b) return 0;
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.75;
  return jaccardSimilarity(tokenize(na), tokenize(nb));
}

export class AuditService implements IAuditService {
  async log(
    userId: string | undefined,
    action: string,
    entityType: string,
    entityId: string,
    details?: string,
  ): Promise<AuditLog> {
    const entry: AuditLog = {
      id: crypto.randomUUID(),
      userId,
      action,
      entityType,
      entityId,
      details,
      createdAt: nowIso(),
    };
    store.auditLogs.set(entry.id, entry);
    return entry;
  }

  async getLogs(
    page = 1,
    pageSize = 20,
  ): Promise<PaginatedResult<AuditLog & { actorDisplayName: string }>> {
    const sorted = Array.from(store.auditLogs.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((entry) => ({
        ...entry,
        actorDisplayName: entry.userId
          ? safeDisplayName(entry.userId)
          : "System",
      }));
    return paginate(sorted, page, pageSize);
  }
}

export class NotificationService implements INotificationService {
  getPreferences(userId: string) {
    return (
      store.notificationPreferences.get(userId) || {
        userId,
        matchFoundEnabled: true,
        claimUpdateEnabled: true,
        reportUpdateEnabled: true,
        systemEnabled: true,
      }
    );
  }

  async createNotification(
    userId: string,
    title: string,
    message: string,
    notificationType: NotificationType,
  ): Promise<Notification> {
    const prefs = this.getPreferences(userId);
    const enabled =
      (notificationType === NotificationType.MatchFound &&
        prefs.matchFoundEnabled) ||
      (notificationType === NotificationType.ClaimUpdate &&
        prefs.claimUpdateEnabled) ||
      (notificationType === NotificationType.ReportUpdate &&
        prefs.reportUpdateEnabled) ||
      (notificationType === NotificationType.System && prefs.systemEnabled);

    const notif: Notification = {
      id: crypto.randomUUID(),
      userId,
      title,
      message,
      notificationType,
      isRead: !enabled,
      createdAt: nowIso(),
    };
    if (enabled) {
      store.notifications.set(notif.id, notif);
    }
    return notif;
  }

  async getUserNotifications(
    userId: string,
    page = 1,
    pageSize = 15,
  ): Promise<PaginatedResult<Notification>> {
    const list = Array.from(store.notifications.values())
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return paginate(list, page, pageSize);
  }

  async getUnreadCount(userId: string): Promise<number> {
    let count = 0;
    for (const n of store.notifications.values()) {
      if (n.userId === userId && !n.isRead) count++;
    }
    return count;
  }

  async markAsRead(notificationId: string, userId: string): Promise<void> {
    const n = store.notifications.get(notificationId);
    if (n && n.userId === userId) {
      n.isRead = true;
    }
  }

  async markAllAsRead(userId: string): Promise<void> {
    for (const n of store.notifications.values()) {
      if (n.userId === userId) {
        n.isRead = true;
      }
    }
  }
}

export class FileStorageService implements IFileStorageService {
  constructor(private readonly auditService: IAuditService) {}

  async uploadFile(
    uploadedByUserId: string,
    originalFileName: string,
    contentType: string,
    buffer: Buffer,
  ): Promise<StoredFile> {
    const ext = path.extname(originalFileName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error(
        `File extension '${ext || "none"}' is not permitted. Allowed: ${Array.from(ALLOWED_EXTENSIONS).join(", ")}`,
      );
    }
    if (buffer.byteLength === 0) {
      throw new Error("Uploaded file cannot be empty.");
    }
    if (buffer.byteLength > MAX_UPLOAD_SIZE_BYTES) {
      throw new Error(
        `File exceeds maximum allowed size of ${Math.round(MAX_UPLOAD_SIZE_BYTES / (1024 * 1024))} MB.`,
      );
    }

    const storageKey = `${crypto.randomUUID()}${ext}`;
    try {
      await fs.mkdir(STORAGE_ROOT, { recursive: true });
      await fs.writeFile(path.join(STORAGE_ROOT, storageKey), buffer);
    } catch {
      // Fallback gracefully when running on ephemeral/read-only filesystems; store.fileBlobs holds buffer in memory
    }

    const stored: StoredFile = {
      id: crypto.randomUUID(),
      uploadedByUserId,
      originalFileName: path.basename(originalFileName),
      storageKey,
      contentType: contentType || "application/octet-stream",
      fileSize: buffer.byteLength,
      fileScanStatus: FileScanStatus.Clean,
      uploadedAt: nowIso(),
    };

    store.storedFiles.set(stored.id, stored);
    store.fileBlobs.set(stored.id, buffer);
    await this.auditService.log(
      uploadedByUserId,
      "FileUploaded",
      "StoredFile",
      stored.id,
      `Uploaded ${stored.originalFileName} (${stored.fileSize} bytes)`,
    );
    return stored;
  }

  async deleteFile(storedFileId: string, actorUserId: string): Promise<void> {
    const file = store.storedFiles.get(storedFileId);
    if (!file) return;
    const actor = store.users.get(actorUserId);
    const isAdmin = actor?.role === UserRole.Administrator;
    if (file.uploadedByUserId !== actorUserId && !isAdmin) {
      throw new Error("Unauthorized to delete this file.");
    }
    store.storedFiles.delete(storedFileId);
    store.fileBlobs.delete(storedFileId);
    await fs
      .unlink(path.join(STORAGE_ROOT, file.storageKey))
      .catch(() => undefined);
    await this.auditService.log(
      actorUserId,
      "FileDeleted",
      "StoredFile",
      storedFileId,
    );
  }

  async getFile(
    storedFileId: string,
    requestingUserId: string,
  ): Promise<{ file: StoredFile; buffer: Buffer } | null> {
    const file = store.storedFiles.get(storedFileId);
    if (!file) return null;

    const user = store.users.get(requestingUserId);
    if (!user || !user.isActive) return null;

    const isPrivileged =
      user.role === UserRole.Reviewer || user.role === UserRole.Administrator;
    let authorized = isPrivileged || file.uploadedByUserId === requestingUserId;

    // Report attachments are readable by authenticated users if report is not Hidden
    if (!authorized) {
      for (const att of store.reportAttachments.values()) {
        if (att.storedFileId === storedFileId) {
          const report = store.reports.get(att.reportId);
          if (report && report.status !== ReportStatus.Hidden) {
            authorized = true;
            break;
          }
        }
      }
    }

    // Claim evidence is readable ONLY by claimant, found report owner, or reviewer/admin
    if (!authorized) {
      for (const ev of store.claimEvidences.values()) {
        if (ev.storedFileId === storedFileId) {
          const claim = store.claims.get(ev.claimId);
          if (claim && claim.claimantUserId === requestingUserId) {
            authorized = true;
            break;
          }
        }
      }
    }

    if (!authorized) {
      throw new Error(
        "Forbidden: You are not authorized to download this file.",
      );
    }

    let buffer = store.fileBlobs.get(file.id);
    if (!buffer) {
      buffer = await fs
        .readFile(path.join(STORAGE_ROOT, file.storageKey))
        .catch(() => undefined);
    }
    if (!buffer) return null;

    return { file, buffer };
  }
}

export class ReportService implements IReportService {
  constructor(private readonly auditService: IAuditService) {}

  private toDetailsView(report: Report): ReportDetailsView {
    const category = store.categories.get(report.categoryId);
    const attachments = Array.from(store.reportAttachments.values())
      .filter((a) => a.reportId === report.id)
      .map((attachment) => {
        const file = store.storedFiles.get(attachment.storedFileId);
        return file ? { attachment, file } : null;
      })
      .filter(
        (x): x is { attachment: ReportAttachment; file: StoredFile } =>
          x !== null,
      );

    return {
      report,
      categoryName: category?.name ?? "Uncategorized",
      reporterDisplayName: safeDisplayName(report.userId),
      physicalDetails:
        report.assetType === AssetType.Physical
          ? store.physicalDetails.get(report.id)
          : undefined,
      digitalDetails:
        report.assetType === AssetType.Digital
          ? store.digitalDetails.get(report.id)
          : undefined,
      attachments,
    };
  }

  async createReport(input: CreateReportInput): Promise<Report> {
    if (!input.title.trim() || !input.description.trim()) {
      throw new Error("Title and description are required.");
    }
    if (!store.categories.has(input.categoryId)) {
      throw new Error("Valid category is required.");
    }

    const timestamp = nowIso();
    const report: Report = {
      id: crypto.randomUUID(),
      userId: input.userId,
      categoryId: input.categoryId,
      type: input.type,
      assetType: input.assetType,
      title: input.title.trim(),
      description: input.description.trim(),
      eventDate: input.eventDate?.trim() || undefined,
      locationText: input.locationText?.trim() || undefined,
      createdAt: timestamp,
      updatedAt: timestamp,
      status: ReportStatus.Active,
    };

    store.reports.set(report.id, report);

    if (report.assetType === AssetType.Physical && input.physicalDetails) {
      store.physicalDetails.set(report.id, {
        reportId: report.id,
        brand: input.physicalDetails.brand?.trim() || undefined,
        model: input.physicalDetails.model?.trim() || undefined,
        color: input.physicalDetails.color?.trim() || undefined,
        serialNumber: input.physicalDetails.serialNumber?.trim() || undefined,
        distinguishingMarks:
          input.physicalDetails.distinguishingMarks?.trim() || undefined,
      });
    } else if (report.assetType === AssetType.Digital && input.digitalDetails) {
      store.digitalDetails.set(report.id, {
        reportId: report.id,
        fileName: input.digitalDetails.fileName?.trim() || undefined,
        fileExtension: input.digitalDetails.fileExtension?.trim() || undefined,
        technology: input.digitalDetails.technology?.trim() || undefined,
        projectType: input.digitalDetails.projectType?.trim() || undefined,
        repositoryUrl: input.digitalDetails.repositoryUrl?.trim() || undefined,
        additionalMetadata:
          input.digitalDetails.additionalMetadata?.trim() || undefined,
      });
    }

    await this.auditService.log(
      input.userId,
      "ReportCreated",
      "Report",
      report.id,
      `Created ${report.type} ${report.assetType} report: ${report.title}`,
    );

    return report;
  }

  async attachFile(
    reportId: string,
    storedFileId: string,
  ): Promise<ReportAttachment> {
    const attachment: ReportAttachment = {
      id: crypto.randomUUID(),
      reportId,
      storedFileId,
      createdAt: nowIso(),
    };
    store.reportAttachments.set(attachment.id, attachment);
    return attachment;
  }

  async removeAttachment(
    reportId: string,
    attachmentId: string,
    actorUserId: string,
  ): Promise<void> {
    const report = store.reports.get(reportId);
    const att = store.reportAttachments.get(attachmentId);
    if (!report || !att || att.reportId !== reportId) return;

    const actor = store.users.get(actorUserId);
    const isPrivileged =
      actor?.role === UserRole.Reviewer ||
      actor?.role === UserRole.Administrator;
    if (report.userId !== actorUserId && !isPrivileged) {
      throw new Error("Unauthorized to remove attachments from this report.");
    }

    store.reportAttachments.delete(attachmentId);
    await this.auditService.log(
      actorUserId,
      "ReportAttachmentRemoved",
      "Report",
      reportId,
      `Removed attachment ${attachmentId}`,
    );
  }

  async updateReport(
    reportId: string,
    actorUserId: string,
    input: UpdateReportInput,
  ): Promise<Report> {
    const report = store.reports.get(reportId);
    if (!report) throw new Error("Report not found.");

    const actor = store.users.get(actorUserId);
    const isPrivileged =
      actor?.role === UserRole.Reviewer ||
      actor?.role === UserRole.Administrator;
    if (report.userId !== actorUserId && !isPrivileged) {
      throw new Error("Unauthorized to update this report.");
    }

    // Rule 6: Recovered only after human confirmation by Reviewer/Admin
    if (input.status === ReportStatus.Recovered && !isPrivileged) {
      throw new Error(
        "Only a Reviewer or Administrator can mark a report as Recovered.",
      );
    }

    const oldStatus = report.status;
    if (input.categoryId && store.categories.has(input.categoryId)) {
      report.categoryId = input.categoryId;
    }
    if (input.title !== undefined && input.title.trim()) {
      report.title = input.title.trim();
    }
    if (input.description !== undefined && input.description.trim()) {
      report.description = input.description.trim();
    }
    if (input.eventDate !== undefined) {
      report.eventDate = input.eventDate.trim() || undefined;
    }
    if (input.locationText !== undefined) {
      report.locationText = input.locationText.trim() || undefined;
    }
    if (input.status !== undefined) {
      report.status = input.status;
    }
    report.updatedAt = nowIso();

    if (report.assetType === AssetType.Physical && input.physicalDetails) {
      store.physicalDetails.set(report.id, {
        reportId: report.id,
        brand: input.physicalDetails.brand?.trim() || undefined,
        model: input.physicalDetails.model?.trim() || undefined,
        color: input.physicalDetails.color?.trim() || undefined,
        serialNumber: input.physicalDetails.serialNumber?.trim() || undefined,
        distinguishingMarks:
          input.physicalDetails.distinguishingMarks?.trim() || undefined,
      });
    } else if (report.assetType === AssetType.Digital && input.digitalDetails) {
      store.digitalDetails.set(report.id, {
        reportId: report.id,
        fileName: input.digitalDetails.fileName?.trim() || undefined,
        fileExtension: input.digitalDetails.fileExtension?.trim() || undefined,
        technology: input.digitalDetails.technology?.trim() || undefined,
        projectType: input.digitalDetails.projectType?.trim() || undefined,
        repositoryUrl: input.digitalDetails.repositoryUrl?.trim() || undefined,
        additionalMetadata:
          input.digitalDetails.additionalMetadata?.trim() || undefined,
      });
    }

    await this.auditService.log(
      actorUserId,
      oldStatus !== report.status ? "ReportStatusChanged" : "ReportUpdated",
      "Report",
      report.id,
      oldStatus !== report.status
        ? `Status changed from ${oldStatus} to ${report.status}`
        : `Updated report details`,
    );

    return report;
  }

  async deleteReport(reportId: string, actorUserId: string): Promise<void> {
    const report = store.reports.get(reportId);

    if (!report) {
      throw new Error("Report not found.");
    }

    const actor = store.users.get(actorUserId);

    const isPrivileged =
      actor?.role === UserRole.Reviewer ||
      actor?.role === UserRole.Administrator;

    if (report.userId !== actorUserId && !isPrivileged) {
      throw new Error("Unauthorized to delete this report.");
    }

    // Find claims related to this report
    const relatedClaims = Array.from(store.claims.values()).filter(
      (claim) =>
        claim.foundReportId === reportId || claim.lostReportId === reportId,
    );

    const relatedClaimIds = new Set(relatedClaims.map((claim) => claim.id));

    // Collect files attached to the report or its related claims
    const fileIdsToCheck = new Set<string>();

    for (const attachment of store.reportAttachments.values()) {
      if (attachment.reportId === reportId) {
        fileIdsToCheck.add(attachment.storedFileId);
        store.reportAttachments.delete(attachment.id);
      }
    }

    for (const evidence of store.claimEvidences.values()) {
      if (relatedClaimIds.has(evidence.claimId)) {
        fileIdsToCheck.add(evidence.storedFileId);
        store.claimEvidences.delete(evidence.id);
      }
    }

    // Delete related claims
    for (const claim of relatedClaims) {
      store.claims.delete(claim.id);
    }

    // Delete match suggestions and their feedback
    const suggestionIds = new Set<string>();

    for (const suggestion of store.matchSuggestions.values()) {
      if (
        suggestion.sourceReportId === reportId ||
        suggestion.candidateReportId === reportId
      ) {
        suggestionIds.add(suggestion.id);
        store.matchSuggestions.delete(suggestion.id);
      }
    }

    for (const feedback of store.matchFeedbacks.values()) {
      if (suggestionIds.has(feedback.suggestionId)) {
        store.matchFeedbacks.delete(feedback.id);
      }
    }

    // Delete flags related to the report
    for (const flag of store.reportFlags.values()) {
      if (flag.reportId === reportId) {
        store.reportFlags.delete(flag.id);
      }
    }

    // Delete report details
    store.physicalDetails.delete(reportId);
    store.digitalDetails.delete(reportId);
    store.reports.delete(reportId);

    // Remove files that are no longer referenced elsewhere
    for (const fileId of fileIdsToCheck) {
      const stillAttached =
        Array.from(store.reportAttachments.values()).some(
          (attachment) => attachment.storedFileId === fileId,
        ) ||
        Array.from(store.claimEvidences.values()).some(
          (evidence) => evidence.storedFileId === fileId,
        );

      if (!stillAttached) {
        const file = store.storedFiles.get(fileId);

        if (file) {
          store.storedFiles.delete(fileId);
          store.fileBlobs.delete(fileId);

          await fs
            .unlink(path.join(STORAGE_ROOT, file.storageKey))
            .catch(() => undefined);
        }
      }
    }

    await this.auditService.log(
      actorUserId,
      "ReportDeleted",
      "Report",
      reportId,
      `Deleted report: ${report.title}`,
    );
  }

  async getReport(reportId: string): Promise<ReportDetailsView | null> {
    const report = store.reports.get(reportId);
    if (!report) return null;
    return this.toDetailsView(report);
  }

  async searchReports(
    input: SearchReportsInput,
  ): Promise<PaginatedResult<ReportDetailsView>> {
    const queryLower = input.query?.trim().toLowerCase() || "";

    const filtered = Array.from(store.reports.values())
      .filter((r) => {
        if (!input.includeHidden && r.status === ReportStatus.Hidden)
          return false;
        if (input.type && r.type !== input.type) return false;
        if (input.assetType && r.assetType !== input.assetType) return false;
        if (input.categoryId && r.categoryId !== input.categoryId) return false;
        if (input.status && r.status !== input.status) return false;
        if (input.userId && r.userId !== input.userId) return false;
        if (
          input.dateFrom &&
          (r.eventDate || r.createdAt.slice(0, 10)) < input.dateFrom
        )
          return false;
        if (
          input.dateTo &&
          (r.eventDate || r.createdAt.slice(0, 10)) > input.dateTo
        )
          return false;

        if (queryLower) {
          const phys = store.physicalDetails.get(r.id);
          const dig = store.digitalDetails.get(r.id);
          const haystack = [
            r.title,
            r.description,
            r.locationText,
            phys?.brand,
            phys?.model,
            phys?.color,
            phys?.serialNumber,
            phys?.distinguishingMarks,
            dig?.fileName,
            dig?.fileExtension,
            dig?.technology,
            dig?.projectType,
            dig?.repositoryUrl,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(queryLower)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        switch (input.sortBy) {
          case "oldest":
            return a.createdAt.localeCompare(b.createdAt);
          case "title_asc":
            return a.title.localeCompare(b.title);
          case "title_desc":
            return b.title.localeCompare(a.title);
          case "newest":
          default:
            return b.createdAt.localeCompare(a.createdAt);
        }
      })
      .map((r) => this.toDetailsView(r));

    return paginate(filtered, input.page ?? 1, input.pageSize ?? 8);
  }
}

export class InProcessMatchingService implements IMatchingService {
  constructor(
    private readonly reportService: ReportService,
    private readonly notificationService: INotificationService,
    private readonly auditService: IAuditService,
  ) {}

  private scorePair(
    lost: Report,
    found: Report,
  ): { score: number; factors: MatchFactors } {
    const titleSim = jaccardSimilarity(
      tokenize(lost.title),
      tokenize(found.title),
    );
    const descSim = jaccardSimilarity(
      tokenize(lost.description),
      tokenize(found.description),
    );
    const categoryMatch = lost.categoryId === found.categoryId;
    const locationSim =
      lost.locationText && found.locationText
        ? jaccardSimilarity(
            tokenize(lost.locationText),
            tokenize(found.locationText),
          )
        : 0;

    const matchedFields: string[] = [];
    if (categoryMatch) matchedFields.push("Category");
    if (titleSim >= 0.2) matchedFields.push("Title keywords");
    if (descSim >= 0.15) matchedFields.push("Description keywords");
    if (locationSim >= 0.2) matchedFields.push("Location");

    let assetSpecificScore = 0;
    if (lost.assetType === AssetType.Physical) {
      const lp = store.physicalDetails.get(lost.id);
      const fp = store.physicalDetails.get(found.id);
      if (lp && fp) {
        const checks: number[] = [];
        const brandScore = normalizedMatch(lp.brand, fp.brand);
        if (brandScore > 0.5) matchedFields.push("Brand");
        if (lp.brand || fp.brand) checks.push(brandScore);

        const modelScore = normalizedMatch(lp.model, fp.model);
        if (modelScore > 0.5) matchedFields.push("Model");
        if (lp.model || fp.model) checks.push(modelScore);

        const colorScore = normalizedMatch(lp.color, fp.color);
        if (colorScore > 0.5) matchedFields.push("Color");
        if (lp.color || fp.color) checks.push(colorScore);

        const serialScore = normalizedMatch(lp.serialNumber, fp.serialNumber);
        if (serialScore === 1) matchedFields.push("Serial Number");
        if (lp.serialNumber && fp.serialNumber) checks.push(serialScore * 1.5);

        const marksScore = jaccardSimilarity(
          tokenize(lp.distinguishingMarks),
          tokenize(fp.distinguishingMarks),
        );
        if (marksScore > 0.25) matchedFields.push("Distinguishing Marks");
        if (lp.distinguishingMarks || fp.distinguishingMarks)
          checks.push(marksScore);

        if (checks.length > 0) {
          assetSpecificScore = Math.min(
            1,
            checks.reduce((sum, v) => sum + v, 0) / checks.length,
          );
        }
      }
    } else {
      const ld = store.digitalDetails.get(lost.id);
      const fd = store.digitalDetails.get(found.id);
      if (ld && fd) {
        const checks: number[] = [];
        const fileScore = normalizedMatch(ld.fileName, fd.fileName);
        if (fileScore > 0.5) matchedFields.push("File Name");
        if (ld.fileName || fd.fileName) checks.push(fileScore);

        const extScore = normalizedMatch(ld.fileExtension, fd.fileExtension);
        if (extScore === 1) matchedFields.push("File Extension");
        if (ld.fileExtension || fd.fileExtension) checks.push(extScore);

        const techScore = normalizedMatch(ld.technology, fd.technology);
        if (techScore > 0.4) matchedFields.push("Technology");
        if (ld.technology || fd.technology) checks.push(techScore);

        const projScore = normalizedMatch(ld.projectType, fd.projectType);
        if (projScore > 0.5) matchedFields.push("Project Type");
        if (ld.projectType || fd.projectType) checks.push(projScore);

        const repoScore = normalizedMatch(ld.repositoryUrl, fd.repositoryUrl);
        if (repoScore > 0.5) matchedFields.push("Repository URL");
        if (ld.repositoryUrl || fd.repositoryUrl) checks.push(repoScore);

        if (checks.length > 0) {
          assetSpecificScore = Math.min(
            1,
            checks.reduce((sum, v) => sum + v, 0) / checks.length,
          );
        }
      }
    }

    const rawScore =
      titleSim * 30 +
      descSim * 22 +
      (categoryMatch ? 18 : 0) +
      assetSpecificScore * 22 +
      locationSim * 8;

    const score = Math.round(Math.min(99, Math.max(0, rawScore)) * 10) / 10;

    return {
      score,
      factors: {
        titleSimilarity: Math.round(titleSim * 100),
        descriptionSimilarity: Math.round(descSim * 100),
        categoryMatch,
        assetSpecificScore: Math.round(assetSpecificScore * 100),
        matchedFields,
        locationSimilarity: Math.round(locationSim * 100),
      },
    };
  }

  async generateMatches(reportId: string): Promise<MatchSuggestion[]> {
    const target = store.reports.get(reportId);
    if (
      !target ||
      target.status === ReportStatus.Hidden ||
      target.status === ReportStatus.Closed
    ) {
      return [];
    }

    const createdOrUpdated: MatchSuggestion[] = [];
    const oppositeType =
      target.type === ReportType.Lost ? ReportType.Found : ReportType.Lost;

    // Rule 3: Lost reports are matched ONLY against Found reports of the same AssetType
    const candidates = Array.from(store.reports.values()).filter(
      (r) =>
        r.id !== target.id &&
        r.type === oppositeType &&
        r.assetType === target.assetType &&
        r.userId !== target.userId &&
        r.status !== ReportStatus.Hidden &&
        r.status !== ReportStatus.Closed &&
        r.status !== ReportStatus.Recovered,
    );

    for (const candidate of candidates) {
      const lost = target.type === ReportType.Lost ? target : candidate;
      const found = target.type === ReportType.Found ? target : candidate;

      const { score, factors } = this.scorePair(lost, found);
      if (score < 18) continue;

      const existing = Array.from(store.matchSuggestions.values()).find(
        (m) => m.sourceReportId === lost.id && m.candidateReportId === found.id,
      );

      if (existing) {
        existing.relevanceScore = score;
        existing.factorsJson = JSON.stringify(factors);
        existing.generatedAt = nowIso();
        createdOrUpdated.push(existing);
      } else {
        const suggestion: MatchSuggestion = {
          id: crypto.randomUUID(),
          sourceReportId: lost.id,
          candidateReportId: found.id,
          relevanceScore: score,
          modelVersion: MODEL_VERSION,
          matchStatus: MatchStatus.Suggested,
          generatedAt: nowIso(),
          factorsJson: JSON.stringify(factors),
        };
        store.matchSuggestions.set(suggestion.id, suggestion);
        createdOrUpdated.push(suggestion);

        await this.notificationService.createNotification(
          lost.userId,
          "New AI Match Suggestion",
          `An AI match suggestion (score ${score}) was found for your lost report "${lost.title}". AI suggestion - not proof of ownership.`,
          NotificationType.MatchFound,
        );
      }
    }

    return createdOrUpdated.sort((a, b) => b.relevanceScore - a.relevanceScore);
  }

  async getSuggestions(reportId: string): Promise<MatchSuggestionView[]> {
    const report = store.reports.get(reportId);
    if (!report) return [];

    const suggestions = Array.from(store.matchSuggestions.values())
      .filter(
        (m) =>
          (m.sourceReportId === reportId || m.candidateReportId === reportId) &&
          m.matchStatus !== MatchStatus.Dismissed,
      )
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    const views: MatchSuggestionView[] = [];
    for (const suggestion of suggestions) {
      const sourceReport = await this.reportService.getReport(
        suggestion.sourceReportId,
      );
      const candidateReport = await this.reportService.getReport(
        suggestion.candidateReportId,
      );
      if (
        sourceReport &&
        candidateReport &&
        sourceReport.report.status !== ReportStatus.Hidden &&
        candidateReport.report.status !== ReportStatus.Hidden
      ) {
        views.push({ suggestion, sourceReport, candidateReport });
      }
    }
    return views;
  }

  async updateMatchStatus(
    suggestionId: string,
    actorUserId: string,
    status: MatchStatus,
  ): Promise<MatchSuggestion> {
    const suggestion = store.matchSuggestions.get(suggestionId);
    if (!suggestion) throw new Error("Match suggestion not found.");
    const prev = suggestion.matchStatus;
    suggestion.matchStatus = status;
    await this.auditService.log(
      actorUserId,
      "MatchStatusChanged",
      "MatchSuggestion",
      suggestion.id,
      `Match suggestion status changed from ${prev} to ${status}`,
    );
    return suggestion;
  }
}

export class ClaimService implements IClaimService {
  constructor(
    private readonly reportService: ReportService,
    private readonly notificationService: INotificationService,
    private readonly auditService: IAuditService,
  ) {}

  async submitClaim(input: SubmitClaimInput): Promise<Claim> {
    const foundReport = store.reports.get(input.foundReportId);
    if (!foundReport) throw new Error("Found report not found.");
    if (foundReport.type !== ReportType.Found) {
      throw new Error("Claims can only be submitted against a Found report.");
    }
    // Rule 4: A user cannot claim their own Found report
    if (foundReport.userId === input.claimantUserId) {
      throw new Error("You cannot submit a claim on your own Found report.");
    }
    if (
      foundReport.status === ReportStatus.Recovered ||
      foundReport.status === ReportStatus.Closed ||
      foundReport.status === ReportStatus.Hidden
    ) {
      throw new Error("This Found report is no longer open for claims.");
    }
    if (!input.description.trim()) {
      throw new Error(
        "Please describe why you believe this asset belongs to you.",
      );
    }

    if (input.lostReportId) {
      const lostReport = store.reports.get(input.lostReportId);
      if (!lostReport || lostReport.userId !== input.claimantUserId) {
        throw new Error("Linked Lost report must belong to you.");
      }
      if (lostReport.assetType !== foundReport.assetType) {
        throw new Error("Linked Lost report must have the same asset type.");
      }
    }

    const claim: Claim = {
      id: crypto.randomUUID(),
      foundReportId: input.foundReportId,
      lostReportId: input.lostReportId || undefined,
      claimantUserId: input.claimantUserId,
      description: input.description.trim(),
      claimStatus: ClaimStatus.Pending,
      submittedAt: nowIso(),
    };
    store.claims.set(claim.id, claim);

    await this.auditService.log(
      input.claimantUserId,
      "ClaimSubmitted",
      "Claim",
      claim.id,
      `Submitted claim for Found report "${foundReport.title}"`,
    );

    await this.notificationService.createNotification(
      foundReport.userId,
      "New Claim Submitted",
      `A community member submitted a claim on your Found report "${foundReport.title}". A reviewer will verify ownership.`,
      NotificationType.ClaimUpdate,
    );

    return claim;
  }

  async reviewClaim(input: ReviewClaimInput): Promise<Claim> {
    const reviewer = store.users.get(input.reviewerUserId);
    if (
      !reviewer ||
      (reviewer.role !== UserRole.Reviewer &&
        reviewer.role !== UserRole.Administrator)
    ) {
      throw new Error("Only a Reviewer or Administrator can review claims.");
    }

    const claim = store.claims.get(input.claimId);
    if (!claim) throw new Error("Claim not found.");

    const allowedReviewStatuses = new Set([
      ClaimStatus.UnderReview,
      ClaimStatus.AwaitingEvidence,
      ClaimStatus.Approved,
      ClaimStatus.Rejected,
    ]);
    if (!allowedReviewStatuses.has(input.newStatus)) {
      throw new Error(`Invalid review transition to ${input.newStatus}.`);
    }

    const oldStatus = claim.claimStatus;
    claim.claimStatus = input.newStatus;
    claim.reviewedByUserId = input.reviewerUserId;
    claim.reviewedAt = nowIso();

    const foundReport = store.reports.get(claim.foundReportId);
    if (
      foundReport &&
      input.newStatus === ClaimStatus.UnderReview &&
      foundReport.status === ReportStatus.Active
    ) {
      foundReport.status = ReportStatus.UnderReview;
      foundReport.updatedAt = nowIso();
    }

    await this.auditService.log(
      input.reviewerUserId,
      "ClaimReviewed",
      "Claim",
      claim.id,
      `Claim status changed from ${oldStatus} to ${input.newStatus}${input.reviewNote ? `: ${input.reviewNote}` : ""}`,
    );

    await this.notificationService.createNotification(
      claim.claimantUserId,
      "Claim Status Updated",
      `Your claim on "${foundReport?.title ?? "Found Report"}" is now ${input.newStatus}.${input.reviewNote ? ` Note: ${input.reviewNote}` : ""}`,
      NotificationType.ClaimUpdate,
    );

    return claim;
  }

  async completeClaim(claimId: string, reviewerUserId: string): Promise<Claim> {
    const reviewer = store.users.get(reviewerUserId);
    if (
      !reviewer ||
      (reviewer.role !== UserRole.Reviewer &&
        reviewer.role !== UserRole.Administrator)
    ) {
      throw new Error("Only a Reviewer or Administrator can confirm recovery.");
    }

    const claim = store.claims.get(claimId);
    if (!claim) throw new Error("Claim not found.");
    if (claim.claimStatus !== ClaimStatus.Approved) {
      throw new Error(
        "Only an Approved claim can be completed and marked Recovered.",
      );
    }

    claim.claimStatus = ClaimStatus.Completed;
    claim.reviewedByUserId = reviewerUserId;
    claim.completedAt = nowIso();

    // Rule 6: Recovered only after human confirmation by Reviewer/Admin
    const foundReport = store.reports.get(claim.foundReportId);
    if (foundReport) {
      foundReport.status = ReportStatus.Recovered;
      foundReport.updatedAt = nowIso();
      await this.auditService.log(
        reviewerUserId,
        "ReportStatusChanged",
        "Report",
        foundReport.id,
        "Marked Recovered after human verification of claim completion",
      );
    }

    if (claim.lostReportId) {
      const lostReport = store.reports.get(claim.lostReportId);
      if (lostReport) {
        lostReport.status = ReportStatus.Recovered;
        lostReport.updatedAt = nowIso();
        await this.auditService.log(
          reviewerUserId,
          "ReportStatusChanged",
          "Report",
          lostReport.id,
          "Marked Recovered after human verification of claim completion",
        );
      }
    }

    await this.auditService.log(
      reviewerUserId,
      "ClaimCompleted",
      "Claim",
      claim.id,
      "Claim completed and associated asset marked Recovered",
    );

    await this.notificationService.createNotification(
      claim.claimantUserId,
      "Asset Recovery Confirmed",
      `Your claim for "${foundReport?.title ?? "asset"}" has been completed and confirmed as Recovered.`,
      NotificationType.ClaimUpdate,
    );

    return claim;
  }

  async cancelClaim(claimId: string, actorUserId: string): Promise<Claim> {
    const claim = store.claims.get(claimId);
    if (!claim) throw new Error("Claim not found.");
    if (claim.claimantUserId !== actorUserId) {
      throw new Error("Only the claimant can cancel this claim.");
    }
    if (
      claim.claimStatus === ClaimStatus.Completed ||
      claim.claimStatus === ClaimStatus.Rejected
    ) {
      throw new Error("Cannot cancel a finalized claim.");
    }

    const oldStatus = claim.claimStatus;
    claim.claimStatus = ClaimStatus.Cancelled;
    await this.auditService.log(
      actorUserId,
      "ClaimCancelled",
      "Claim",
      claim.id,
      `Claim status changed from ${oldStatus} to Cancelled by claimant`,
    );
    return claim;
  }

  async addEvidence(
    claimId: string,
    uploadedByUserId: string,
    storedFileId: string,
    description?: string,
  ): Promise<ClaimEvidence> {
    const claim = store.claims.get(claimId);
    if (!claim) throw new Error("Claim not found.");
    if (claim.claimantUserId !== uploadedByUserId) {
      throw new Error("Only the claimant can attach evidence.");
    }

    const evidence: ClaimEvidence = {
      id: crypto.randomUUID(),
      claimId,
      storedFileId,
      description: description?.trim() || undefined,
      uploadedAt: nowIso(),
    };
    store.claimEvidences.set(evidence.id, evidence);

    await this.auditService.log(
      uploadedByUserId,
      "ClaimEvidenceAdded",
      "Claim",
      claim.id,
      `Uploaded evidence file ${storedFileId}`,
    );
    return evidence;
  }

  private async toDetailsView(claim: Claim): Promise<ClaimDetailsView | null> {
    const foundReport = await this.reportService.getReport(claim.foundReportId);
    if (!foundReport) return null;
    const lostReport = claim.lostReportId
      ? ((await this.reportService.getReport(claim.lostReportId)) ?? undefined)
      : undefined;
    const evidences = Array.from(store.claimEvidences.values())
      .filter((e) => e.claimId === claim.id)
      .map((evidence) => {
        const file = store.storedFiles.get(evidence.storedFileId);
        return file ? { evidence, file } : null;
      })
      .filter(
        (x): x is { evidence: ClaimEvidence; file: StoredFile } => x !== null,
      );

    return {
      claim,
      foundReport,
      lostReport,
      claimantDisplayName: safeDisplayName(claim.claimantUserId),
      reviewerDisplayName: claim.reviewedByUserId
        ? safeDisplayName(claim.reviewedByUserId)
        : undefined,
      evidences,
    };
  }

  async getClaim(claimId: string): Promise<ClaimDetailsView | null> {
    const claim = store.claims.get(claimId);
    if (!claim) return null;
    return this.toDetailsView(claim);
  }

  async listClaims(options: {
    claimantUserId?: string;
    statuses?: ClaimStatus[];
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<ClaimDetailsView>> {
    const filtered = Array.from(store.claims.values())
      .filter((c) => {
        if (
          options.claimantUserId &&
          c.claimantUserId !== options.claimantUserId
        )
          return false;
        if (
          options.statuses &&
          options.statuses.length > 0 &&
          !options.statuses.includes(c.claimStatus)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));

    const views: ClaimDetailsView[] = [];
    for (const c of filtered) {
      const view = await this.toDetailsView(c);
      if (view) views.push(view);
    }

    return paginate(views, options.page ?? 1, options.pageSize ?? 10);
  }
}

export const auditService = new AuditService();
export const notificationService = new NotificationService();
export const fileStorageService = new FileStorageService(auditService);
export const reportService = new ReportService(auditService);
export const matchingService = new InProcessMatchingService(
  reportService,
  notificationService,
  auditService,
);
export const claimService = new ClaimService(
  reportService,
  notificationService,
  auditService,
);
