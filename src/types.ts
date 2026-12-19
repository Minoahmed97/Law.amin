export type WorkspaceTab = 'refutation' | 'drafting' | 'vault' | 'editor' | 'cases';

export type DraftingPath = 'refutation' | 'free';

export interface AuthStatus {
  authenticated: boolean;
  username: string | null;
  envConfigured: boolean;
  needsFirstRunClaim: boolean;
}

export interface ServerCapabilities {
  generalKeysCount: number;
  visionKeysCount: number;
  generalModelsCount: number;
  visionModelsCount: number;
  vapidEnabled: boolean;
  vapidPublicKey: string | null;
  maxExecutionMs: number;
  maxAutoContinuations: number;
  isVercel: boolean;
}

export interface TaskStepItem {
  id: string;
  label: string;
  fileId?: string;
  localFileId?: string;
  inputSubmitted?: boolean;
  mimeType?: string;
  documentId?: string;
  documentName?: string;
  documentKind?: 'image' | 'pdf';
  pageNumber?: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  extractedText?: string;
  error?: string;
}

export type ServerTaskType =
  | 'ocr_batch'
  | 'refutation'
  | 'drafting'
  | 'style_analysis'
  | 'case_summary'
  | 'legal_qualification'
  | 'draft_review'
  | 'chat_action';

export type ServerTaskStatus = 'queued' | 'running' | 'continuing' | 'completed' | 'failed' | 'cancelled';

export interface ServerTask {
  id: string;
  type: ServerTaskType;
  status: ServerTaskStatus;
  title: string;
  caseId?: string;
  payload: Record<string, unknown>;
  steps: TaskStepItem[];
  currentStepIndex: number;
  partialText: string;
  continuationCount: number;
  result?: Record<string, unknown>;
  error?: string;
  createdAt: string;
  updatedAt: string;
  workflowRunId?: string;
  workflowHookToken?: string;
  pushSubscriptionAttached?: boolean;
}

export interface UploadedDocMeta {
  id: string;
  name: string;
  kind: 'image' | 'pdf_page' | 'pdf_text' | 'word';
  extractedText: string;
  createdAt: string;
  localFileId?: string;
}

export interface CaseHistoryEntry {
  id: string;
  timestamp: string;
  kind: 'ocr' | 'refutation' | 'drafting' | 'chat_edit' | 'qualification' | 'draft_review';
  title: string;
  summarySnippet: string;
}

export interface LegalCase {
  id: string;
  name: string;
  facts: string;
  requests: string;
  uploadedFiles: UploadedDocMeta[];
  refutationAnalysis: string;
  qualificationRecommendation?: string;
  qualificationReport?: string;
  refutationWorkType: string;
  refutationDraftingPrompt: string;
  refutationFactAudit?: {
    checked: number; found: number; coveragePercent: number;
    missing: Array<{ source: string; kind: string; value: string }>;
  };
  refutationQualityIssues?: string[];
  draftFactAudit?: {
    checked: number; found: number; coveragePercent: number;
    missing: Array<{ source: string; kind: string; value: string }>;
  };
  draftQualityIssues?: string[];
  draftText: string;
  draftReviewRecommendation?: string;
  draftReviewReport?: string;
  draftReviewedText?: string;
  draftWorkType: string;
  summaryReport: string;
  summaryUpdatedAt?: string;
  history: CaseHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface VaultSample {
  id: string;
  title: string;
  category: string;
  content: string;
  isTemplate: boolean;
  templateHeader: string;
  createdAt: string;
}

export interface VaultProfile {
  id: string;
  styleSummary: string;
  updatedAt: string;
}

export interface EditorDocumentState {
  id: string;
  title: string;
  htmlContent: string;
  fontFamily: 'Amiri' | 'Cairo' | 'Noto Naskh Arabic';
  fontSizePt: number;
  textAlign: 'right' | 'center' | 'left' | 'justify';
  linedPage: boolean;
  hasSideMargin: boolean;
  sideMarginWidthMm: number;
  sideMarginText: string;
  selectedTemplateId: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  mode: 'edit' | 'qa' | 'extract';
  text: string;
  createdAt: string;
}
