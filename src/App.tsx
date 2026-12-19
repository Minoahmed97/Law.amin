import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  FileEdit,
  FileSignature,
  FolderOpen,
  Loader2,
  LogOut,
  Scale,
  X,
} from 'lucide-react';
import { CasesView } from './components/CasesView';
import { DraftingView } from './components/DraftingView';
import { EditorView } from './components/EditorView';
import { LoginScreen } from './components/LoginScreen';
import { GeminiDiagnostics } from './components/GeminiDiagnostics';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RefutationView } from './components/RefutationView';
import { VaultView } from './components/VaultView';
import { useBackgroundTasks } from './hooks/useBackgroundTasks';
import { useNotifications } from './hooks/useNotifications';
import { apiFetch, setMemoryAuthToken } from './lib/api';
import {
  deleteLocalCase,
  deleteVaultSample,
  getActiveCaseId,
  getSavedEditorState,
  getVaultStyleProfile,
  getWorkspaceDraftState,
  listLocalCases,
  listVaultSamples,
  saveEditorState,
  saveLocalCase,
  saveVaultSample,
  saveVaultStyleProfile,
  saveWorkspaceDraftState,
  setActiveCaseId,
} from './lib/idb';
import type {
  AuthStatus,
  DraftingPath,
  EditorDocumentState,
  LegalCase,
  ServerCapabilities,
  VaultProfile,
  VaultSample,
  WorkspaceTab,
} from './types';

function createEmptyCase(name = 'قضية متداولة جديدة'): LegalCase {
  const now = new Date().toISOString();
  return {
    id: `case_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    facts: '',
    requests: '',
    uploadedFiles: [],
    refutationAnalysis: '',
    qualificationRecommendation: '',
    qualificationReport: '',
    refutationWorkType: '',
    refutationDraftingPrompt: '',
    draftText: '',
    draftReviewRecommendation: '',
    draftReviewReport: '',
    draftReviewedText: '',
    draftWorkType: '',
    summaryReport: '',
    history: [],
    createdAt: now,
    updatedAt: now,
  };
}

function createInitialEditorState(): EditorDocumentState {
  return {
    id: 'active_editor_doc',
    title: 'مستند قانوني جديد',
    htmlContent: '',
    fontFamily: 'Amiri',
    fontSizePt: 14,
    textAlign: 'right',
    linedPage: false,
    hasSideMargin: false,
    sideMarginWidthMm: 46,
    sideMarginText: '',
    selectedTemplateId: '',
    updatedAt: new Date().toISOString(),
  };
}

function textToEditorHtml(text: string): string {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(
      (line) =>
        `<p>${line
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')}</p>`
    )
    .join('');
}

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [capabilities, setCapabilities] = useState<ServerCapabilities | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('refutation');
  const [draftingPath, setDraftingPath] = useState<DraftingPath>('refutation');

  const [cases, setCases] = useState<LegalCase[]>([]);
  const [activeCaseIdState, setActiveCaseIdState] = useState<string>('');
  const [vaultSamples, setVaultSamples] = useState<VaultSample[]>([]);
  const [vaultProfile, setVaultProfile] = useState<VaultProfile | null>(null);
  const [editorState, setEditorState] = useState<EditorDocumentState>(
    createInitialEditorState
  );
  const [showNotifDrawer, setShowNotifDrawer] = useState(false);
  const [showGeminiDiagnostics, setShowGeminiDiagnostics] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const hydratedRef = useRef(false);
  const summarizedHistoryCountRef = useRef<Record<string, number>>({});

  // Online/offline tracking
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Auth check
  const checkAuth = useCallback(async () => {
    try {
      const status = await apiFetch<AuthStatus>('/api/auth/status');
      setAuthStatus(status);
    } catch {
      setAuthStatus({
        authenticated: false,
        username: null,
        envConfigured: true,
        needsFirstRunClaim: false,
      });
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  // Load capabilities when authenticated
  useEffect(() => {
    if (!authStatus?.authenticated) return;
    apiFetch<ServerCapabilities>('/api/config/capabilities')
      .then(setCapabilities)
      .catch(() => {});
  }, [authStatus?.authenticated]);

  const notifications = useNotifications(
    capabilities?.vapidPublicKey || null,
    Boolean(capabilities?.vapidEnabled)
  );

  const { tasks, startTask, cancelTask } = useBackgroundTasks(
    Boolean(authStatus?.authenticated),
    notifications.notifyTaskComplete,
    Boolean(capabilities?.vapidEnabled)
  );

  // Open the originating case/workspace when a background push notification is clicked.
  useEffect(() => {
    if (!authStatus?.authenticated || typeof window === 'undefined') return;
    const taskId = new URLSearchParams(window.location.search).get('task');
    if (!taskId) return;

    const task = tasks.find((item) => item.id === taskId);
    if (!task) return;
    if (
      task.caseId &&
      cases.length > 0 &&
      !cases.some((legalCase) => legalCase.id === task.caseId)
    ) {
      return;
    }

    if (task.caseId) {
      setActiveCaseIdState(task.caseId);
      void setActiveCaseId(task.caseId);
    }

    const draftingTask =
      task.type === 'drafting' ||
      task.type === 'draft_review' ||
      (task.type === 'ocr_batch' && task.payload?.target === 'drafting');
    setActiveTab(draftingTask ? 'drafting' : task.type === 'case_summary' ? 'cases' : 'refutation');

    const cleanUrl = `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);
  }, [authStatus?.authenticated, tasks, cases]);

  // Hydrate all 100% local IndexedDB stores on mount
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;

    void (async () => {
      const [loadedCases, savedActiveId, loadedSamples, loadedProfile, savedEditor, wsDraft] =
        await Promise.all([
          listLocalCases(),
          getActiveCaseId(),
          listVaultSamples(),
          getVaultStyleProfile(),
          getSavedEditorState(),
          getWorkspaceDraftState(),
        ]);

      if (loadedCases.length === 0) {
        const initial = createEmptyCase('قضية متداولة ١');
        await saveLocalCase(initial);
        await setActiveCaseId(initial.id);
        setCases([initial]);
        setActiveCaseIdState(initial.id);
      } else {
        setCases(loadedCases);
        const foundActive = loadedCases.find((c) => c.id === savedActiveId);
        const chosenId = foundActive ? foundActive.id : loadedCases[0].id;
        setActiveCaseIdState(chosenId);
        await setActiveCaseId(chosenId);
      }

      setVaultSamples(loadedSamples);
      setVaultProfile(loadedProfile);
      if (savedEditor) setEditorState(savedEditor);
      if (wsDraft?.activeTab) {
        setActiveTab(wsDraft.activeTab as WorkspaceTab);
      }
      if (wsDraft?.draftingPath) {
        setDraftingPath(wsDraft.draftingPath as DraftingPath);
      }
    })();
  }, []);

  // Persist tab & path across Refresh
  useEffect(() => {
    if (!hydratedRef.current) return;
    void saveWorkspaceDraftState({ activeTab, draftingPath });
  }, [activeTab, draftingPath]);

  const activeCase =
    cases.find((c) => c.id === activeCaseIdState) || cases[0] || null;

  const updateActiveCase = useCallback(
    (updater: (prev: LegalCase) => LegalCase) => {
      setCases((prevList) => {
        const targetId = activeCaseIdState || prevList[0]?.id;
        return prevList.map((c) => {
          if (c.id !== targetId) return c;
          const updated = {
            ...updater(c),
            updatedAt: new Date().toISOString(),
          };
          void saveLocalCase(updated);
          return updated;
        });
      });
    },
    [activeCaseIdState]
  );

  // Auto-refresh Case Summary Report in background when major milestones finish
  useEffect(() => {
    if (!authStatus?.authenticated || !activeCase) return;
    const hCount = activeCase.history.length;
    if (hCount === 0) return;
    const lastSumCount = summarizedHistoryCountRef.current[activeCase.id] || 0;
    const hasMajorResult = Boolean(
      activeCase.refutationAnalysis || activeCase.draftText
    );
    if (hasMajorResult && hCount > lastSumCount) {
      summarizedHistoryCountRef.current[activeCase.id] = hCount;
      const targetId = activeCase.id;
      void startTask({
        type: 'case_summary',
        title: `تحديث تلقائي لتلخيص القضية: ${activeCase.name}`,
        caseId: targetId,
        payload: {
          caseName: activeCase.name,
          facts: activeCase.facts,
          requests: activeCase.requests,
          latestRefutation: activeCase.refutationAnalysis,
          latestDraft: activeCase.draftText,
          prevSummary: activeCase.summaryReport,
        },
      })
        .then((resTask) => {
          const sum = String(resTask.result?.summary || '').trim();
          if (sum) {
            setCases((prev) =>
              prev.map((c) => {
                if (c.id !== targetId) return c;
                const next = {
                  ...c,
                  summaryReport: sum,
                  summaryUpdatedAt: new Date().toISOString(),
                };
                void saveLocalCase(next);
                return next;
              })
            );
          }
        })
        .catch(() => {});
    }
  }, [authStatus?.authenticated, activeCase, startTask]);

  const handleChangeEditorState = useCallback(
    (updater: (prev: EditorDocumentState) => EditorDocumentState) => {
      setEditorState((prev) => {
        const next = updater(prev);
        void saveEditorState(next);
        return next;
      });
    },
    []
  );

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setMemoryAuthToken(null);
    await checkAuth();
  };

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center text-sm text-[#475569]">
        جاري التحقق من الجلسة...
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <LoginScreen
        authStatus={authStatus}
        onAuthenticated={() => {
          void checkAuth();
        }}
      />
    );
  }

  const activeRunningCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'running' || t.status === 'continuing'
  ).length;

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'refutation', label: 'التفنيد', icon: Scale },
    { id: 'drafting', label: 'الصياغة', icon: FileSignature },
    { id: 'vault', label: 'الخزينة', icon: BookOpen },
    { id: 'editor', label: 'المحرر', icon: FileEdit },
    { id: 'cases', label: 'القضايا', icon: FolderOpen },
  ];

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A] flex flex-col pb-20 md:pb-8">
      {/* Top Navigation Bar (3-zone contract) */}
      <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E2E8F0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-[54px] md:h-[62px] flex items-center justify-between gap-4 md:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('refutation')}
            className="text-xl font-bold tracking-tight text-[#0F2942] whitespace-nowrap shrink-0 cursor-pointer"
          >
            أمين
          </button>

          {/* Zone 2: 5 Workspace Nav Links on Desktop */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#0F2942] text-[#0F2942]'
                      : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action (Notifications / Install) */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setShowGeminiDiagnostics(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer whitespace-nowrap"
            >
              <Activity className="w-4 h-4" />
              <span>فحص Gemini</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNotifDrawer(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer whitespace-nowrap"
            >
              {activeRunningCount > 0 ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#9A7B2C]" />
              ) : (
                <Bell className="w-4 h-4" />
              )}
              <span>الإشعارات</span>
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Context Strip below header */}
      <div className="no-print bg-[#F1F5F9] border-b border-[#E2E8F0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-[#0F2942] truncate">
              القضية النشطة: {activeCase?.name || '—'}
            </span>
            {activeRunningCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#9A7B2C] font-semibold">
                  مهام قيد التنفيذ بالخلفية ({activeRunningCount})
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span>{authStatus.username}</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1 text-[#334155] hover:text-[#DC2626] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'refutation' && activeCase && (
          <RefutationView
            activeCase={activeCase}
            tasks={tasks}
            onUpdateCase={updateActiveCase}
            startTask={startTask}
            onSendToDrafting={({
              workType,
              draftingPrompt,
              analysis,
              facts,
              requests,
            }) => {
              updateActiveCase((prev) => ({
                ...prev,
                refutationWorkType: workType,
                refutationDraftingPrompt: draftingPrompt,
                refutationAnalysis: analysis,
                facts,
                requests,
                draftWorkType: workType,
              }));
              setDraftingPath('refutation');
              setActiveTab('drafting');
            }}
          />
        )}

        {activeTab === 'drafting' && activeCase && (
          <DraftingView
            activeCase={activeCase}
            pathMode={draftingPath}
            onChangePathMode={setDraftingPath}
            vaultProfile={vaultProfile}
            tasks={tasks}
            onUpdateCase={updateActiveCase}
            startTask={startTask}
            onTransferToEditor={(draftText, workType) => {
              handleChangeEditorState((prev) => ({
                ...prev,
                title: workType || prev.title,
                htmlContent: textToEditorHtml(draftText),
                updatedAt: new Date().toISOString(),
              }));
              setActiveTab('editor');
            }}
          />
        )}

        {activeTab === 'vault' && (
          <VaultView
            samples={vaultSamples}
            styleProfile={vaultProfile}
            startTask={startTask}
            onAddSample={async (sample) => {
              await saveVaultSample(sample);
              setVaultSamples((prev) => [sample, ...prev]);
            }}
            onDeleteSample={async (id) => {
              await deleteVaultSample(id);
              setVaultSamples((prev) => prev.filter((s) => s.id !== id));
            }}
            onSaveStyleProfile={async (profile) => {
              await saveVaultStyleProfile(profile);
              setVaultProfile(profile);
            }}
          />
        )}

        {activeTab === 'editor' && (
          <EditorView
            docState={editorState}
            templates={vaultSamples.filter((s) => s.isTemplate)}
            onChangeDocState={handleChangeEditorState}
          />
        )}

        {activeTab === 'cases' && (
          <CasesView
            cases={cases}
            activeCaseId={activeCaseIdState}
            startTask={startTask}
            onSelectAndRecallCase={async (caseId, destination) => {
              setActiveCaseIdState(caseId);
              await setActiveCaseId(caseId);
              setActiveTab(destination);
            }}
            onCreateNewCase={async (name) => {
              const created = createEmptyCase(name);
              await saveLocalCase(created);
              await setActiveCaseId(created.id);
              setCases((prev) => [created, ...prev]);
              setActiveCaseIdState(created.id);
            }}
            onRenameCase={async (caseId, newName) => {
              setCases((prev) =>
                prev.map((c) => {
                  if (c.id !== caseId) return c;
                  const updated = {
                    ...c,
                    name: newName,
                    updatedAt: new Date().toISOString(),
                  };
                  void saveLocalCase(updated);
                  return updated;
                })
              );
            }}
            onDeleteCase={async (caseId) => {
              await deleteLocalCase(caseId);
              setCases((prev) => {
                const remaining = prev.filter((c) => c.id !== caseId);
                if (activeCaseIdState === caseId && remaining[0]) {
                  setActiveCaseIdState(remaining[0].id);
                  void setActiveCaseId(remaining[0].id);
                }
                return remaining;
              });
            }}
            onUpdateCaseSummary={async (caseId, summaryReport) => {
              setCases((prev) =>
                prev.map((c) => {
                  if (c.id !== caseId) return c;
                  const updated = {
                    ...c,
                    summaryReport,
                    summaryUpdatedAt: new Date().toISOString(),
                  };
                  void saveLocalCase(updated);
                  return updated;
                })
              );
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Thumb Navigation Bar (<= 15% sticky cap with header) */}
      <nav className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#E2E8F0]">
        <div className="grid grid-cols-5 items-center h-[60px]">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  active ? 'text-[#0F2942]' : 'text-[#64748B]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-semibold leading-none">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="no-print fixed bottom-20 md:bottom-4 left-4 z-50 rounded-lg bg-[#D97706] px-3.5 py-2 text-xs font-semibold text-white shadow-md">
          وضع عدم الاتصال — يتم استخدام البيانات المحفوظة محلياً
        </div>
      )}

      {showGeminiDiagnostics && (
        <GeminiDiagnostics onClose={() => setShowGeminiDiagnostics(false)} />
      )}

      {/* Notifications & Background Web Push Setup Modal */}
      {showNotifDrawer && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md bg-white rounded-xl border border-[#E2E8F0] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0]">
              <h3 className="text-base font-bold text-[#0F2942]">
                إشعارات المهام في الخلفية
              </h3>
              <button
                type="button"
                onClick={() => setShowNotifDrawer(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-[#334155] space-y-2 leading-relaxed">
              <div>
                حالة إذن المتصفح:{' '}
                <strong className="text-[#0F2942]">
                  {notifications.permission === 'granted'
                    ? 'مفعل'
                    : notifications.permission === 'denied'
                      ? 'مرفوض من إعدادات المتصفح'
                      : 'بانتظار التفعيل'}
                </strong>
              </div>
              <div>
                حالة الدفع في الخلفية (Web Push / Service Worker):{' '}
                <strong className="text-[#0F2942]">
                  {capabilities?.vapidEnabled
                    ? notifications.pushSubscribed
                      ? 'مشترك ومفعل'
                      : 'مفعل على السيرفر — اضغط تفعيل الإشعارات للاشتراك'
                    : 'يتطلب ضبط مفاتيح VAPID على Vercel'}
                </strong>
              </div>
            </div>

            {!capabilities?.vapidEnabled && (
              <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 text-xs text-[#475569] space-y-1.5 leading-relaxed">
                <div className="font-bold text-[#0F2942]">
                  إعدادات Web Push على Vercel عند إغلاق التطبيق تماماً:
                </div>
                <p>
                  لتلقي إشعارات الدفع والهاتف في الخلفية، أضف المتغيرات التالية في إعدادات البيئة على Vercel:
                </p>
                <div className="font-mono-num text-[11px] bg-white border border-[#CBD5E1] rounded p-2 text-[#0F172A]">
                  VAPID_PUBLIC_KEY
                  <br />
                  VAPID_PRIVATE_KEY
                  <br />
                  VAPID_SUBJECT=mailto:your@email.com
                </div>
              </div>
            )}

            {notifications.statusMessage && (
              <div className="rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs text-[#0F2942]">
                {notifications.statusMessage}
              </div>
            )}

            <div className="space-y-2 max-h-64 overflow-y-auto">
              <div className="text-xs font-bold text-[#0F2942]">مهام السيرفر</div>
              {tasks.length === 0 ? (
                <div className="text-xs text-[#64748B]">لا توجد مهام محفوظة.</div>
              ) : tasks.slice(0, 12).map((task) => {
                const running = task.status === 'queued' || task.status === 'running' || task.status === 'continuing';
                const statusLabel = task.status === 'completed' ? 'مكتملة' :
                  task.status === 'failed' ? 'فشلت' :
                  task.status === 'cancelled' ? 'متوقفة' :
                  task.status === 'queued' ? 'في الانتظار' : 'قيد التنفيذ';
                return (
                  <div key={task.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#0F2942]">{task.title}</div>
                      <div className="text-[11px] text-[#64748B]">{statusLabel}</div>
                    </div>
                    {running && (
                      <button
                        type="button"
                        onClick={() => void cancelTask(task.id).catch(() => {})}
                        className="shrink-0 rounded-md border border-[#FCA5A5] px-2.5 py-1.5 text-[11px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        إيقاف
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={() => void notifications.requestNotificationPermission()}
                className="flex-1 min-h-[44px] rounded-lg bg-[#0F2942] text-white text-xs font-semibold hover:bg-[#173A5E] cursor-pointer"
              >
                طلب وتفعيل إذن الإشعارات
              </button>
              {capabilities?.vapidEnabled && (
                <button
                  type="button"
                  onClick={() => void notifications.testPushNotification()}
                  className="min-h-[44px] px-4 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer"
                >
                  إرسال تجربة
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
