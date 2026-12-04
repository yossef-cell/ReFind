# ReFind - Project Context (read first, every session)

## What this is
ReFind is a public web app for Lost & Found of PHYSICAL and DIGITAL assets. Registered users create Lost/Found reports, search, get AI-ranked match suggestions and submit claims. Reviewers/Admins verify claims by hand.
HARD RULE: AI only suggests candidates. It never proves ownership, never approves a claim, never sets a report to Recovered. RelevanceScore is a ranking indicator, not a probability.

## Stack
C#, latest installed LTS .NET, ASP.NET Core MVC, EF Core + SQL Server, ASP.NET Core Identity, Bootstrap 5, vanilla JS. One web project organised in folders. No external AI APIs (privacy): matching runs in-process behind an interface.

## Folders
Domain/Entities, Domain/Enums, Data (AppDbContext, Migrations, Seed), Services/Interfaces, Services/Implementations, Controllers, ViewModels, Views, wwwroot, Storage (uploads, OUTSIDE wwwroot), ReFind.Tests (xUnit)

## Source of truth: the Final Class Diagram (Guid Id everywhere, UTC timestamps)
- ApplicationUser : IdentityUser<Guid> (+FullName, CreatedAt, IsActive). Roles: RegisteredUser, Reviewer, Administrator.
- Category: Id, Name, Description, ParentCategoryId?, IsActive
- Report: Id, UserId, CategoryId, ReportType Type, AssetType, Title, Description, EventDate?, LocationText?, CreatedAt, UpdatedAt, ReportStatus Status
- PhysicalAssetDetails (1:0..1 Report): Brand?, Model?, Color?, SerialNumber?, DistinguishingMarks?
- DigitalAssetDetails (1:0..1 Report): FileName?, FileExtension?, Technology?, ProjectType?, RepositoryUrl?, AdditionalMetadata?
- StoredFile: Id, UploadedByUserId, OriginalFileName, StorageKey, ContentType, FileSize, FileScanStatus, UploadedAt
- ReportAttachment: Id, ReportId, StoredFileId, CreatedAt
- MatchSuggestion: Id, SourceReportId (lost), CandidateReportId (found), RelevanceScore decimal, ModelVersion, MatchStatus, GeneratedAt, FactorsJson? (small addition to show matching factors, FR-38)
- Claim: Id, FoundReportId, LostReportId?, ClaimantUserId, ReviewedByUserId?, Description, ClaimStatus, SubmittedAt, ReviewedAt?, CompletedAt?
- ClaimEvidence: Id, ClaimId, StoredFileId, Description?, UploadedAt
- Notification: Id, UserId, Title, Message, NotificationType, IsRead, CreatedAt
- AuditLog: Id, UserId?, Action, EntityType, EntityId, Details?, CreatedAt

Enums: ReportType{Lost,Found}; AssetType{Physical,Digital}; ReportStatus{Active,Matched,UnderReview,Recovered,Closed,Hidden}; ClaimStatus{Pending,UnderReview,AwaitingEvidence,Approved,Rejected,Completed,Cancelled}; FileScanStatus{Pending,Clean,Infected,Failed}; MatchStatus{Suggested,Reviewed,Accepted,Dismissed}; NotificationType{MatchFound,ClaimUpdate,ReportUpdate,System}

Service interfaces: IReportService(CreateReport, UpdateReport, GetReport, SearchReports); IMatchingService(GenerateMatches, GetSuggestions); IClaimService(SubmitClaim, ReviewClaim, CompleteClaim); IFileStorageService(UploadFile, DeleteFile, GetFile). Add INotificationService and IAuditService as needed.

## Business rules
1. Login required for everything except Home, Login, Register, Forgot password (search included).
2. ReportType and ReportStatus are separate. ClaimStatus is independent of ReportStatus.
3. Lost reports are matched only against Found reports of the same AssetType.
4. A user cannot claim their own Found report.
5. Digital Lost reports never require uploading the original file.
6. Recovered only after human confirmation by Reviewer/Admin. Never from AI.
7. Never expose other users' email/phone in search, details or notifications.
8. Every status change and claim decision writes an AuditLog (actor + timestamp).
9. Uploads: extension whitelist + max size from config, validated server-side, stored outside wwwroot, random StorageKey, authorization check on every download.
10. Lists are paginated. AI suggestions are always labelled 'AI suggestion - not proof of ownership'.

## Code rules
async/await, constructor DI, ViewModels (not entities) in views, server-side validation + anti-forgery, [Authorize] by default, no secrets in code (user-secrets/appsettings), DeleteBehavior.Restrict where cascade cycles are possible.

## How to work
Do ONLY the phase I ask for. Do not refactor unrelated files. Run `dotnet build` (and tests if any) and fix errors yourself before finishing. End with a summary of max 10 lines: files changed + how to run/test.
