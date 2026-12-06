import crypto from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { store } from "../data/store.js";
import {
  AssetType,
  MatchStatus,
  ReportStatus,
  ReportType,
  UserRole,
} from "../domain/enums.js";
import {
  AuthenticatedRequest,
  requireAuth,
  setFlash,
  verifyCsrf,
} from "../middleware/auth.js";
import {
  auditService,
  fileStorageService,
  matchingService,
  reportService,
} from "../services/implementations.js";

export const reportsRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Number(process.env.MAX_UPLOAD_SIZE_BYTES || 5 * 1024 * 1024),
  },
});

const reportUpload = upload.fields([
  { name: "attachments", maxCount: 5 },
  { name: "attachment", maxCount: 1 },
]);

function extractUploadedFiles(req: AuthenticatedRequest): Express.Multer.File[] {
  const filesObj = req.files as Record<string, Express.Multer.File[]> | undefined;
  if (!filesObj) return req.file ? [req.file] : [];
  return [
    ...(filesObj.attachments || []),
    ...(filesObj.attachment || []),
  ];
}

// Rule 1: Login required for everything except Home, Login, Register, Forgot password (search included)
reportsRouter.use(requireAuth);

async function renderSearch(req: AuthenticatedRequest, res: any) {
  const query = typeof req.query.q === "string" ? req.query.q : "";
  const type = Object.values(ReportType).includes(req.query.type as ReportType)
    ? (req.query.type as ReportType)
    : undefined;
  const assetType = Object.values(AssetType).includes(
    req.query.assetType as AssetType,
  )
    ? (req.query.assetType as AssetType)
    : undefined;
  const categoryId =
    typeof req.query.categoryId === "string" && req.query.categoryId
      ? req.query.categoryId
      : undefined;
  const status = Object.values(ReportStatus).includes(
    req.query.status as ReportStatus,
  )
    ? (req.query.status as ReportStatus)
    : undefined;
  const mine = req.query.mine === "true";
  const dateFrom =
    typeof req.query.dateFrom === "string" && req.query.dateFrom
      ? req.query.dateFrom
      : undefined;
  const dateTo =
    typeof req.query.dateTo === "string" && req.query.dateTo
      ? req.query.dateTo
      : undefined;
  const validSorts = new Set(["newest", "oldest", "title_asc", "title_desc"]);
  const sortBy =
    typeof req.query.sortBy === "string" && validSorts.has(req.query.sortBy)
      ? (req.query.sortBy as "newest" | "oldest" | "title_asc" | "title_desc")
      : "newest";
  const page = Math.max(1, Number(req.query.page || 1) || 1);

  const isPrivileged =
    req.currentUser?.role === UserRole.Reviewer ||
    req.currentUser?.role === UserRole.Administrator;

  const result = await reportService.searchReports({
    query,
    type,
    assetType,
    categoryId,
    status,
    userId: mine ? req.currentUser!.id : undefined,
    dateFrom,
    dateTo,
    sortBy,
    includeHidden: isPrivileged,
    page,
    pageSize: 8,
  });

  res.render("reports/index", {
    title: mine ? "My Reports" : "Browse & Search Reports",
    result,
    categories: Array.from(store.categories.values()).filter((c) => c.isActive),
    filters: {
      query,
      type: type || "",
      assetType: assetType || "",
      categoryId: categoryId || "",
      status: status || "",
      dateFrom: dateFrom || "",
      dateTo: dateTo || "",
      sortBy,
      mine,
    },
    ReportType,
    AssetType,
    ReportStatus,
  });
}

reportsRouter.get("/", renderSearch);
reportsRouter.get("/search", renderSearch);

reportsRouter.get("/create", (req: AuthenticatedRequest, res) => {
  res.render("reports/create", {
    title: "Create Report",
    categories: Array.from(store.categories.values()).filter((c) => c.isActive),
    ReportType,
    AssetType,
    error: null,
    form: {},
  });
});

reportsRouter.post(
  "/create",
  reportUpload,
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const categories = Array.from(store.categories.values()).filter(
      (c) => c.isActive,
    );
    try {
      const type = req.body.type as ReportType;
      const assetType = req.body.assetType as AssetType;
      if (
        !Object.values(ReportType).includes(type) ||
        !Object.values(AssetType).includes(assetType)
      ) {
        throw new Error("Invalid report type or asset type.");
      }

      const report = await reportService.createReport({
        userId: req.currentUser!.id,
        categoryId: String(req.body.categoryId || ""),
        type,
        assetType,
        title: String(req.body.title || ""),
        description: String(req.body.description || ""),
        eventDate: String(req.body.eventDate || ""),
        locationText: String(req.body.locationText || ""),
        physicalDetails:
          assetType === AssetType.Physical
            ? {
                brand: req.body.brand,
                model: req.body.model,
                color: req.body.color,
                serialNumber: req.body.serialNumber,
                distinguishingMarks: req.body.distinguishingMarks,
              }
            : undefined,
        digitalDetails:
          assetType === AssetType.Digital
            ? {
                fileName: req.body.fileName,
                fileExtension: req.body.fileExtension,
                technology: req.body.technology,
                projectType: req.body.projectType,
                repositoryUrl: req.body.repositoryUrl,
                additionalMetadata: req.body.additionalMetadata,
              }
            : undefined,
      });

      for (const file of extractUploadedFiles(req)) {
        const stored = await fileStorageService.uploadFile(
          req.currentUser!.id,
          file.originalname,
          file.mimetype,
          file.buffer,
        );
        await reportService.attachFile(report.id, stored.id);
      }

      await matchingService.generateMatches(report.id);
      setFlash(
        req,
        res,
        "success",
        "Report submitted and scanned for in-process AI match suggestions.",
      );
      return res.redirect(`/reports/${report.id}`);
    } catch (err: any) {
      return res.status(400).render("reports/create", {
        title: "Create Report",
        categories,
        ReportType,
        AssetType,
        error: err?.message || "Unable to create report.",
        form: req.body,
      });
    }
  },
);

reportsRouter.get("/:id", async (req: AuthenticatedRequest, res) => {
  const details = await reportService.getReport(String(req.params.id));
  if (!details) {
    return res.status(404).render("error", {
      title: "Report Not Found",
      statusCode: 404,
      message: "The requested report could not be found.",
    });
  }

  const isPrivileged =
    req.currentUser!.role === UserRole.Reviewer ||
    req.currentUser!.role === UserRole.Administrator;

  if (
    details.report.status === ReportStatus.Hidden &&
    !isPrivileged &&
    details.report.userId !== req.currentUser!.id
  ) {
    return res.status(404).render("error", {
      title: "Report Not Found",
      statusCode: 404,
      message: "This report is not publicly visible.",
    });
  }

  const suggestions = await matchingService.getSuggestions(details.report.id);
  const myLostReports = Array.from(store.reports.values()).filter(
    (r) =>
      r.userId === req.currentUser!.id &&
      r.type === ReportType.Lost &&
      r.assetType === details.report.assetType &&
      r.status !== ReportStatus.Closed &&
      r.status !== ReportStatus.Recovered,
  );

  const openFlagCount = Array.from(store.reportFlags.values()).filter(
    (f) => f.reportId === details.report.id && f.status === "Open",
  ).length;
  const feedbackBySuggestion = new Map<
    string,
    { helpful: number; notHelpful: number }
  >();
  for (const fb of store.matchFeedbacks.values()) {
    const cur = feedbackBySuggestion.get(fb.suggestionId) || {
      helpful: 0,
      notHelpful: 0,
    };
    if (fb.isHelpful) cur.helpful++;
    else cur.notHelpful++;
    feedbackBySuggestion.set(fb.suggestionId, cur);
  }

  res.render("reports/details", {
    title: details.report.title,
    details,
    suggestions,
    myLostReports,
    openFlagCount,
    feedbackBySuggestion,
    isOwner: details.report.userId === req.currentUser!.id,
    isPrivileged,
    ReportType,
    AssetType,
    ReportStatus,
    MatchStatus,
  });
});

reportsRouter.get("/:id/edit", async (req: AuthenticatedRequest, res) => {
  const details = await reportService.getReport(String(req.params.id));
  if (!details) {
    return res.status(404).render("error", {
      title: "Not Found",
      statusCode: 404,
      message: "Report not found.",
    });
  }
  const isPrivileged =
    req.currentUser!.role === UserRole.Reviewer ||
    req.currentUser!.role === UserRole.Administrator;
  if (details.report.userId !== req.currentUser!.id && !isPrivileged) {
    return res.status(403).render("error", {
      title: "Forbidden",
      statusCode: 403,
      message: "You cannot edit this report.",
    });
  }

  res.render("reports/edit", {
    title: "Edit Report",
    details,
    categories: Array.from(store.categories.values()).filter((c) => c.isActive),
    isPrivileged,
    ReportStatus,
    AssetType,
    error: null,
  });
});

reportsRouter.post(
  "/:id/edit",
  reportUpload,
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const details = await reportService.getReport(String(req.params.id));
    if (!details) {
      return res.status(404).render("error", {
        title: "Not Found",
        statusCode: 404,
        message: "Report not found.",
      });
    }
    const isPrivileged =
      req.currentUser!.role === UserRole.Reviewer ||
      req.currentUser!.role === UserRole.Administrator;

    try {
      await reportService.updateReport(details.report.id, req.currentUser!.id, {
        categoryId: req.body.categoryId,
        title: req.body.title,
        description: req.body.description,
        eventDate: req.body.eventDate,
        locationText: req.body.locationText,
        status: req.body.status as ReportStatus,
        physicalDetails:
          details.report.assetType === AssetType.Physical
            ? {
                brand: req.body.brand,
                model: req.body.model,
                color: req.body.color,
                serialNumber: req.body.serialNumber,
                distinguishingMarks: req.body.distinguishingMarks,
              }
            : undefined,
        digitalDetails:
          details.report.assetType === AssetType.Digital
            ? {
                fileName: req.body.fileName,
                fileExtension: req.body.fileExtension,
                technology: req.body.technology,
                projectType: req.body.projectType,
                repositoryUrl: req.body.repositoryUrl,
                additionalMetadata: req.body.additionalMetadata,
              }
            : undefined,
      });

      const removeIdsRaw = req.body.removeAttachmentIds;
      const removeIds = Array.isArray(removeIdsRaw)
        ? removeIdsRaw.map(String)
        : removeIdsRaw
          ? [String(removeIdsRaw)]
          : [];
      for (const attId of removeIds) {
        await reportService.removeAttachment(
          details.report.id,
          attId,
          req.currentUser!.id,
        );
      }

      for (const file of extractUploadedFiles(req)) {
        const stored = await fileStorageService.uploadFile(
          req.currentUser!.id,
          file.originalname,
          file.mimetype,
          file.buffer,
        );
        await reportService.attachFile(details.report.id, stored.id);
      }

      await matchingService.generateMatches(details.report.id);
      setFlash(req, res, "success", "Report updated successfully.");
      return res.redirect(`/reports/${details.report.id}`);
    } catch (err: any) {
      return res.status(400).render("reports/edit", {
        title: "Edit Report",
        details,
        categories: Array.from(store.categories.values()).filter(
          (c) => c.isActive,
        ),
        isPrivileged,
        ReportStatus,
        AssetType,
        error: err?.message || "Unable to update report.",
      });
    }
  },
);

reportsRouter.post(
  "/:id/generate-matches",
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const reportId = String(req.params.id);
    const created = await matchingService.generateMatches(reportId);
    setFlash(
      req,
      res,
      "info",
      `In-process matching complete: ${created.length} candidate suggestion(s) ranked.`,
    );
    res.redirect(`/reports/${reportId}`);
  },
);

reportsRouter.post(
  "/matches/:suggestionId/status",
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const status = req.body.status as MatchStatus;
    const returnReportId = String(req.body.reportId || "");
    if (Object.values(MatchStatus).includes(status)) {
      await matchingService.updateMatchStatus(
        String(req.params.suggestionId),
        req.currentUser!.id,
        status,
      );
      setFlash(req, res, "info", `Match suggestion marked as ${status}.`);
    }
    res.redirect(returnReportId ? `/reports/${returnReportId}` : "/reports");
  },
);

reportsRouter.post(
  "/:id/flag",
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const reportId = String(req.params.id);
    const report = store.reports.get(reportId);
    if (!report) {
      setFlash(req, res, "danger", "Report not found.");
      return res.redirect("/reports");
    }
    const reason = String(req.body.reason || "").trim();
    if (!reason) {
      setFlash(
        req,
        res,
        "danger",
        "Please provide a reason for flagging this report.",
      );
      return res.redirect(`/reports/${reportId}`);
    }
    const flag = {
      id: crypto.randomUUID(),
      reportId,
      reportedByUserId: req.currentUser!.id,
      reason,
      status: "Open" as const,
      createdAt: new Date().toISOString(),
    };
    store.reportFlags.set(flag.id, flag);
    await auditService.log(
      req.currentUser!.id,
      "ReportFlagged",
      "ReportFlag",
      flag.id,
      `Flagged report ${reportId}: ${reason}`,
    );
    setFlash(req, res, "warning", "Report flagged for moderator review.");
    res.redirect(`/reports/${reportId}`);
  },
);

reportsRouter.post(
  "/matches/:suggestionId/feedback",
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const suggestionId = String(req.params.suggestionId);
    const returnReportId = String(req.body.reportId || "");
    const isHelpful = req.body.isHelpful === "true";
    const comment = String(req.body.comment || "").trim() || undefined;
    const fb = {
      id: crypto.randomUUID(),
      suggestionId,
      userId: req.currentUser!.id,
      isHelpful,
      comment,
      createdAt: new Date().toISOString(),
    };
    store.matchFeedbacks.set(fb.id, fb);
    await auditService.log(
      req.currentUser!.id,
      "MatchFeedbackSubmitted",
      "MatchSuggestion",
      suggestionId,
      `${isHelpful ? "Helpful" : "Not helpful"}${comment ? `: ${comment}` : ""}`,
    );
    setFlash(
      req,
      res,
      "info",
      "Thank you for your feedback on this AI match suggestion.",
    );
    res.redirect(returnReportId ? `/reports/${returnReportId}` : "/reports");
  },
);

reportsRouter.post(
  "/:id/delete",
  (req, _res, next) => {
    console.log("DELETE ROUTE HIT:", req.method, req.originalUrl);
    next();
  },
  verifyCsrf,
  async (req: AuthenticatedRequest, res) => {
    const reportId = String(req.params.id);

    try {
      await reportService.deleteReport(reportId, req.currentUser!.id);

      setFlash(req, res, "success", "Report deleted successfully.");
      return res.redirect("/reports");
    } catch (err: any) {
      setFlash(req, res, "danger", err?.message || "Unable to delete report.");

      return res.redirect(`/reports/${reportId}`);
    }
  },
);
