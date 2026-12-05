export enum UserRole {
  RegisteredUser = 'RegisteredUser',
  Reviewer = 'Reviewer',
  Administrator = 'Administrator',
}

export enum ReportType {
  Lost = 'Lost',
  Found = 'Found',
}

export enum AssetType {
  Physical = 'Physical',
  Digital = 'Digital',
}

export enum ReportStatus {
  Active = 'Active',
  Matched = 'Matched',
  UnderReview = 'UnderReview',
  Recovered = 'Recovered',
  Closed = 'Closed',
  Hidden = 'Hidden',
}

export enum ClaimStatus {
  Pending = 'Pending',
  UnderReview = 'UnderReview',
  AwaitingEvidence = 'AwaitingEvidence',
  Approved = 'Approved',
  Rejected = 'Rejected',
  Completed = 'Completed',
  Cancelled = 'Cancelled',
}

export enum FileScanStatus {
  Pending = 'Pending',
  Clean = 'Clean',
  Infected = 'Infected',
  Failed = 'Failed',
}

export enum MatchStatus {
  Suggested = 'Suggested',
  Reviewed = 'Reviewed',
  Accepted = 'Accepted',
  Dismissed = 'Dismissed',
}

export enum NotificationType {
  MatchFound = 'MatchFound',
  ClaimUpdate = 'ClaimUpdate',
  ReportUpdate = 'ReportUpdate',
  System = 'System',
}
