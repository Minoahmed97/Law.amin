import crypto from 'crypto';
import {
  getExecutionConfig,
} from './env.ts';
import {
  COMPLETION_MARKER,
  EGYPTIAN_LAWYER_SYSTEM_PROMPT,
  cleanCompletionMarker,
  runGeneralTextStep,
  runGeneralJsonStep,
  runVisionOcrStep,
} from './gemini.ts';
import { sendPushToAll } from './push.ts';
import {
  getTaskById,
  getUploadedFile,
  listTasks,
  saveTask,
  type ServerTask,
  type ServerTaskType,
  type TaskStepItem,
} from './storage.ts';
import { buildFactCompletenessLedger, auditFactCompleteness, formatFactCompletenessLedger } from './legalFactsCompleteness.ts';
import { prepareLegalStrategy } from './legalStrategy.ts';
import { inspectGeneratedArabicText } from './qualityGuard.ts';

const cancelledTaskIds = new Set<string>();
const activeTaskControllers = new Map<string, AbortController>();

function assertTaskNotCancelled(taskId: string): void {
  if (cancelledTaskIds.has(taskId)) throw new Error('تم إيقاف المهمة بواسطة المستخدم');
}

function persistTask(task: ServerTask, writeThrough = true): ServerTask {
  if (cancelledTaskIds.has(task.id)) {
    task.status = 'cancelled';
    task.error = 'تم إيقاف المهمة بواسطة المستخدم';
  }
  if (task.type === 'ocr_batch' && task.status === 'completed') {
    const chars = task.steps.reduce((sum, step) => sum + (step.extractedText || '').length, 0);
    console.info('[OCR_RESULT_SAVED]', { taskId: task.id, extractedChars: chars, at: new Date().toISOString() });
  }
  return writeThrough ? saveTask(task) : task;
}

export function cancelServerTask(taskId: string): ServerTask | null {
  const task = getTaskById(taskId);
  if (!task) return null;
  if (['completed', 'failed', 'cancelled'].includes(task.status)) return task;
  cancelledTaskIds.add(taskId);
  activeTaskControllers.get(taskId)?.abort();
  task.status = 'cancelled';
  task.error = 'تم إيقاف المهمة بواسطة المستخدم';
  console.info('[AI_TASK_CANCELLED]', { taskId, at: new Date().toISOString() });
  return saveTask(task);
}

function buildOcrDocuments(steps: TaskStepItem[]): Array<{
  id: string; name: string; kind: 'image' | 'pdf'; text: string; pageCount: number; localFileId?: string;
}> {
  const grouped = new Map<string, {
    id: string; name: string; kind: 'image' | 'pdf'; localFileId?: string;
    pages: Array<{ pageNumber: number; text: string }>;
    texts: string[];
  }>();
  for (const step of steps) {
    const text = String(step.extractedText || '').trim();
    if (!text || step.status !== 'completed') continue;
    const id = step.documentId || step.id;
    const name = step.documentName || step.label;
    const kind = step.documentKind || (step.mimeType === 'application/pdf' ? 'pdf' : 'image');
    const group = grouped.get(id) || { id, name, kind, localFileId: step.localFileId, pages: [], texts: [] };
    if (typeof step.pageNumber === 'number' && step.pageNumber > 0) {
      group.pages.push({ pageNumber: step.pageNumber, text });
    } else {
      group.texts.push(text);
    }
    grouped.set(id, group);
  }
  return [...grouped.values()].map((group) => {
    const orderedPages = group.pages.sort((a, b) => a.pageNumber - b.pageNumber);
    const pageText = orderedPages.map((page) => `--- صفحة ${page.pageNumber} ---\n${page.text}`);
    const text = [...pageText, ...group.texts].join('\n\n').trim();
    return {
      id: group.id,
      name: group.name,
      kind: group.kind,
      text,
      pageCount: orderedPages.length || group.texts.length,
      localFileId: group.localFileId,
    };
  });
}

function smartMergeContinuation(existing: string, nextChunk: string): string {
  const cleanExisting = existing.replace(COMPLETION_MARKER, '');
  const cleanNext = nextChunk;
  if (!cleanExisting) return cleanNext;

  // Avoid duplicate overlap at seam if model repeated last few words
  const maxOverlap = Math.min(180, cleanExisting.length, cleanNext.length);
  for (let len = maxOverlap; len >= 20; len--) {
    const suffix = cleanExisting.slice(-len);
    if (cleanNext.startsWith(suffix)) {
      return cleanExisting + cleanNext.slice(len);
    }
  }
  return cleanExisting + cleanNext;
}

function parseRefutationSections(rawText: string): {
  analysis: string;
  workType: string;
  draftingPrompt: string;
} {
  const cleaned = cleanCompletionMarker(rawText);
  const analysisMatch = cleaned.match(
    /\[التقرير_التحليلي\]([\s\S]*?)(?=\[نوع_العمل_القانوني\]|\[رسالة_التوجيه_للصياغة\]|$)/
  );
  const workTypeMatch = cleaned.match(
    /\[نوع_العمل_القانوني\]([\s\S]*?)(?=\[رسالة_التوجيه_للصياغة\]|$)/
  );
  const promptMatch = cleaned.match(/\[رسالة_التوجيه_للصياغة\]([\s\S]*?)$/);

  const analysis = analysisMatch ? analysisMatch[1].trim() : cleaned;
  const workType = workTypeMatch
    ? workTypeMatch[1].replace(/\n+/g, ' ').trim()
    : 'مذكرة دفاع';
  const draftingPrompt = promptMatch
    ? promptMatch[1].trim()
    : `صياغة ${workType} بناءً على الوقائع والطلبات ونتائج التفنيد المعتمدة.`;

  return { analysis, workType, draftingPrompt };
}

function buildRefutationPrompt(payload: Record<string, unknown>): string {
  const facts = String(payload.facts || '');
  const requests = String(payload.requests || '');
  const caseSummary = String(payload.caseSummary || '');
  const strategy = prepareLegalStrategy({
    task: 'deconstruct',
    facts,
    requests,
    priorAnalysis: caseSummary,
    courtType: String(payload.courtType || ''),
    caseNumber: String(payload.caseNumber || ''),
    opponentName: String(payload.opponentName || ''),
    judicialWorkType: String(payload.workType || ''),
  });
  const factLedger = formatFactCompletenessLedger(
    buildFactCompletenessLedger([{ label: 'الوقائع والمستندات المقدمة', text: facts }])
  );

  return `[ملف الاستراتيجية القانونية]\n${strategy.context}\n\n${factLedger}\n\nقم بإعداد تفنيد قانوني تحليلي شامل ومتقن وفقاً للقانون المصري وأحكام القضاء المصري المستقرة.

${caseSummary ? `ملخص ما سبق في ملف القضية المتداولة (للبناء عليه دون تضخم):\n${caseSummary}\n\n` : ''}الوقائع والمستندات المستخرجة:
${facts}

طلبات المحامي:
${requests || 'لم يحدد المحامي طلبات مخصصة؛ استخلص الطلبات القانونية اللازمة والمحققة لمصلحة الموكل من واقع الأوراق.'}

المطلوب إخراجه بدقة وتنظيم وبنفس العناوين المحددة أدناه:
[التقرير_التحليلي]
اكتب التفنيد القانوني الشامل متضمناً:
1. التكييف القانوني السليم للواقعة والاختصاص القضائي.
2. الثغرات القانونية والإجرائية والموضوعية في موقف الخصم أو أوراق الدعوى (إن وجدت في الأوراق فقط).
3. الدفوع الشكلية والموضوعية المتاحة وفق القانون المصري دون اختلاق نصوص أو وقائع.
4. أوجه القوة والضعف والمستندات أو الإجراءات المكملة المطلوبة.

[نوع_العمل_القانوني]
اذكر في سطر واحد محدد نوع العمل أو المستند القانوني الأنسب الذي يقتضيه التفنيد (مثل: صحيفة دعوى، مذكرة دفاع، مذكرة ختامية، مذكرة رد وتعقيب، إنذار على يد محضر، مرافعة جنائية شفوية، حافظة مستندات، أو غيرها).

[رسالة_التوجيه_للصياغة]
اكتب رسالة توجيه واضحة ومباشرة وجاهزة للإرسال إلى واجهة الصياغة القانونية تتضمن: نوع العمل المطلوب، والمحكمة/الجهة القضائية المستخلصة إن وجدت في الوقائع، والأساس القانوني والدفوع المعتمدة والطلبات النهائية التي يجب الالتزام بها حرفياً عند الصياغة.`;
}

function buildDraftingPrompt(payload: Record<string, unknown>): string {
  const mode = String(payload.mode || 'free');
  const workType = String(payload.workType || '');
  const facts = String(payload.facts || '');
  const requests = String(payload.requests || '');
  const refutationPrompt = String(payload.refutationPrompt || '');
  const refutationAnalysis = String(payload.refutationAnalysis || '');
  const styleProfile = String(payload.styleProfile || '');
  const caseSummary = String(payload.caseSummary || '');
  const strategy = prepareLegalStrategy({
    task: 'drafting',
    facts,
    requests,
    priorAnalysis: caseSummary,
    courtType: String(payload.courtType || ''),
    caseNumber: String(payload.caseNumber || ''),
    clientRole: String(payload.clientRole || ''),
    judicialWorkType: workType,
  });
  const factLedger = formatFactCompletenessLedger(
    buildFactCompletenessLedger([{ label: 'الوقائع والمستندات المقدمة', text: facts }])
  );

  const styleBlock = styleProfile
    ? `\nملف محاكاة أسلوب المحامي الشخصي (من خزينة النماذج السابقة — التزم بالبناء اللغوي وتسلسل الأفكار وافتتاح الكلام وخاتمته فقط، ويُمنع منعاً باتاً إدراج أو نسخ أي ترويسة مكتب أو بيانات محامٍ من القوالب):\n${styleProfile}\n`
    : '';

  const summaryBlock = caseSummary
    ? `\nتقرير ملخص ما سبق في ملف القضية المتداولة (للبناء عليه وتجنب التكرار):\n${caseSummary}\n`
    : '';

  if (mode === 'refutation') {
    return `[ملف الاستراتيجية القانونية]\n${strategy.context}\n\n${factLedger}\n\nأنت مكلف بتنفيذ الصياغة القانونية النهائية التامة عبر **مسار التفنيد**.
التزم التزاماً حرفياً بنوع العمل القانوني والرسالة الموجّهة والوقائع والطلبات الواردة من التفنيد كما هي، دون إعادة تحليل أو فتح القضية من جديد أو تغيير مسارها.
${styleBlock}${summaryBlock}
نوع العمل القانوني المحدد من التفنيد: ${workType}

رسالة التوجيه المعتمدة من التفنيد:
${refutationPrompt}

الخلاصة التحليلية للتفنيد:
${refutationAnalysis}

الوقائع:
${facts}

الطلبات:
${requests || 'وفق ما انتهت إليه رسالة التوجيه في التفنيد.'}

اكتب المستند القضائي كاملاً جاهزاً للاستخدام والمراجعة في المحاكم المصرية، مع الالتزام الكامل بعدم اختلاق أي وقائع أو أرقام مواد غير متأكد منها، ودون إضافة ترويسة مكتب.`;
  }

  return `[ملف الاستراتيجية القانونية]\n${strategy.context}\n\n${factLedger}\n\nأنت مكلف بإعداد صياغة قانونية كاملة عبر **مسار الصياغة الحرة** وفق القانون المصري وأصول الصياغة القضائية المصرية.
${styleBlock}${summaryBlock}
نوع العمل القضائي المطلوب: ${workType || 'مذكرة / مستند قانوني مناسب للوقائع'}

الوقائع والأوراق المقدمة:
${facts}

الطلبات / الغاية المطلوبة:
${requests || 'تحديد وصياغة الطلبات القانونية اللازمة استناداً إلى الوقائع المقدمة فقط.'}

حلل الوقائع المقدمة بدقة وصُغ المستند القانوني كاملاً متكاملاً بالأسلوب القضائي المصري الرصين، دون اختلاق وقائع أو مواد غير متأكد منها، ودون إدراج ترويسة مكتب.`;
}

function buildStyleAnalysisPrompt(payload: Record<string, unknown>): string {
  const samples = Array.isArray(payload.samples) ? payload.samples : [];
  const joined = samples
    .map((s, idx) => {
      const item = s as { title?: string; content?: string };
      return `--- نموذج ${idx + 1}: ${item.title || 'بدون عنوان'} ---\n${String(item.content || '').slice(0, 6000)}`;
    })
    .join('\n\n');

  return `حلل النماذج القانونية السابقة للمحامي لاستخراج "بصمة الأسلوب الشخصي" بدقة حتى تتم محاكاتها لاحقاً في الصياغة القانونية.
تنبيه حاسم: استبعد تماماً وتجاهل "ترويسة المكتب" وبيانات المحامي وعنوانه وأرقام الهواتف والشعارات عند تحليل الأسلوب؛ لأن الترويسة تُدار داخل القوالب المستقلة في المحرر.

المطلوب تحديده بوضوح وإيجاز عملي:
1. طريقة افتتاح الكلام والبسملة أو الديباجة القضائية المعتادة.
2. تسلسل الأفكار وبناء الفقرات (كيف ينتقل من الوقائع إلى الدفوع ثم الأسانيد ثم الطلبات).
3. المفردات والتراكيب اللغوية المميزة والروابط البلاغية التي يفضلها المحامي.
4. أسلوب صياغة الطلبات الختامية وخاتمة المستند.

النماذج المرفوعة:
${joined}`;
}

function buildCaseSummaryPrompt(payload: Record<string, unknown>): string {
  const caseName = String(payload.caseName || '');
  const facts = String(payload.facts || '');
  const requests = String(payload.requests || '');
  const latestRefutation = String(payload.latestRefutation || '');
  const latestDraft = String(payload.latestDraft || '');
  const prevSummary = String(payload.prevSummary || '');

  return `أعد "تقرير ملخص" مركزاً ودقيقاً للقضية المتداولة (${caseName}) بحيث يُستخدم لاحقاً كمرجع مختصر بدلاً من إرسال كامل المستندات الطويلة في المراحل التالية لتجنب تضخم المدخلات.
اذكر فقط الحقائق الثابتة دون اختلاق أو زيادة:
- أطراف النزاع وصفاتهم (كما وردت في الأوراق فقط).
- ملخص الوقائع الجوهرية والتواريخ المؤكدة.
- الطلبات والدفوع الأساسية التي سبق تقريرها في التفنيد أو الصياغة.
- آخر ما انتهت إليه القضية وحالتها الحالية.

${prevSummary ? `التلخيص السابق:\n${prevSummary}\n\n` : ''}${facts ? `الوقائع الحالية:\n${facts.slice(0, 6000)}\n\n` : ''}${requests ? `الطلبات:\n${requests}\n\n` : ''}${latestRefutation ? `خلاصة آخر تفنيد:\n${latestRefutation.slice(0, 4000)}\n\n` : ''}${latestDraft ? `خلاصة آخر صياغة:\n${latestDraft.slice(0, 4000)}\n\n` : ''}`;
}

function buildLegalQualificationPrompt(payload: Record<string, unknown>): string {
  const facts = String(payload.facts || payload.disputeDetails || '').trim();
  const requests = String(payload.requests || '').trim();
  const clientGoals = String(payload.clientGoals || '').trim();
  const priorAnalysis = String(payload.caseSummary || payload.priorAnalysis || '').trim();
  const strategy = prepareLegalStrategy({
    task: 'qualification',
    facts,
    disputeDetails: facts,
    requests,
    clientGoals,
    priorAnalysis,
    customInstructions: 'دراسة الموقف والبدائل السابقة على التقاضي دون إنشاء مستند قضائي أو إعادة التفنيد.',
  });
  const factLedger = formatFactCompletenessLedger(
    buildFactCompletenessLedger([{ label: 'تفاصيل النزاع والوقائع المقدمة', text: facts }])
  );

  return [
    '[مهمة دراسة الموقف القانوني والبدائل قبل التقاضي — وفق القانون المصري]',
    'هذه المهمة ليست إعادة للتفنيد أو تقريراً لتكييف الدعوى وتحديد نوع الصحيفة؛ التفنيد هو المسؤول عن تحليل المستندات وتحديد المستند القضائي.',
    'ابدأ بخلاصة عملية تجيب عن سؤال المحامي: هل الموقف صالح لاتخاذ إجراء الآن، أم يلزم استكمال دليل أو اتخاذ خطوة سابقة؟',
    'افحص الوقائع الثابتة والادعاءات والبيانات الناقصة، ومراكز الأطراف ومصادر الالتزام والمواعيد والإجراءات السابقة ذات الصلة.',
    'قيّم قوة الموقف ومواطن الضعف ومخاطر الإثبات والتقادم أو السقوط أو فوات المواعيد عند انطباقها، وحدد المستندات والأدلة الناقصة تحديداً عملياً.',
    'قارن البدائل السابقة على التقاضي بحسب ملاءمتها للوقائع: التفاوض أو التسوية أو الصلح، توجيه إنذار أو إعذار رسمي، تقديم تظلم أو شكوى أو طلب إداري، طلب إثبات حالة أو ندب خبير أو إجراء تحفظي، أو رفع الدعوى عند اكتمال شروطها.',
    'لكل بديل بيّن غرضه ومتطلباته ومخاطره وأثره الإجرائي المتوقع دون الجزم بما لا تسنده الأوراق. اذكر متى يكون التقاضي هو المسار الأنسب وما الذي يجب استيفاؤه قبله.',
    'لا تنشئ صحيفة أو مذكرة أو تقرير تفنيد، ولا تعِد تحديد نوع المستند القضائي؛ يمكن للمحامي نقل الوقائع والدراسة لاحقاً إلى الصياغة واختيار نوع المستند بنفسه.',
    'لا تستخدم خزنة المحامي أو نماذجها. لا تختلق واقعة أو مادة قانونية أو حكماً أو رقم طعن؛ وإذا تعذر التيقن من مرجع فاذكر أنه يحتاج إلى تحقق.',
    '',
    '[سياق الاستراتيجية القانونية]',
    strategy.context,
    '',
    '[مراجعة اكتمال الوقائع]',
    factLedger,
    '',
    '[تفاصيل النزاع]',
    facts,
    '',
    '[طلبات أو هدف المحامي]',
    requests || clientGoals || 'لم يحدد المحامي طلباً أو هدفاً إضافياً؛ قيّم الموقف من الوقائع المقدمة فقط.',
    priorAnalysis ? '\n[ملخص سابق للقضية]\n' + priorAnalysis : '',
    '',
    'أخرج توصية مهنية موجزة للمحامي بين [[AMIN_STRATEGY]] و[[/AMIN_STRATEGY]] ثم الدراسة الكاملة بين [[AMIN_DOCUMENT]] و[[/AMIN_DOCUMENT]]. لا تعرض سلسلة التفكير الداخلية ولا تكرر العلامات داخل النص.',
  ].join('\n');
}

function buildDraftReviewPrompt(payload: Record<string, unknown>): string {
  const draftText = String(payload.draftText || '').trim();
  const facts = String(payload.facts || '').trim();
  const requests = String(payload.requests || '').trim();
  const caseContext = String(payload.caseContext || '').trim();
  const styleProfile = String(payload.styleProfile || '').trim();
  const workType = String(payload.workType || 'مستند قانوني');
  const enhancementType = String(payload.enhancementType || 'auditCheck');
  const strategy = prepareLegalStrategy({
    task: 'refinement',
    facts,
    requests,
    priorDraft: draftText,
    priorAnalysis: caseContext,
    judicialWorkType: workType,
    customInstructions: 'مراجعة المسودة الحالية وتحسينها مع الحفاظ على الوقائع والطلبات والبنية الصحيحة.',
  });
  const enhancementLabels: Record<string, string> = {
    moreDecisive: 'اجعل الصياغة أكثر حسماً وقوة قانونية مع تعزيز العبارات القضائية الصارمة.',
    addPrecedents: 'راجع الحاجة إلى مبادئ وأحكام قضائية مصرية مؤيدة، ولا تضف أي حكم أو رقم طعن إلا إذا كان متحققاً؛ وإلا ضع تنبيهاً للتحقق.',
    addProceduralDefenses: 'افحص الدفوع الشكلية والإجرائية ذات الصلة فقط، ولا تضف أي دفع إلا إذا كان له سند محدد ظاهر في المسودة أو سياق القضية.',
    auditCheck: 'راجع المسودة وتأكد من اكتمال الديباجة والوقائع والأسباب والأسانيد والطلبات الختامية.',
  };
  const styleBlock = styleProfile
    ? '\n[بصمة أسلوب المحامي — محاكاة الأسلوب فقط دون استيراد بيانات قضايا أو ترويسات]\n' + styleProfile
    : '';

  return [
    '[تدقيق ومراجعة قانونية عميقة للمسودة القضائية]',
    'الهدف المطلوب: ' + (enhancementLabels[enhancementType] || enhancementLabels.auditCheck),
    '[ملف الاستراتيجية القانونية وسياق القضية]',
    strategy.context,
    styleBlock,
    '[الوقائع والطلبات المرجعية]',
    facts,
    requests ? '\n[الطلبات التي حددها المحامي]\n' + requests : '',
    caseContext ? '\n[سياق القضية السابق]\n' + caseContext : '',
    '[المسودة الحالية — المرجع الأساسي ولا يجوز إسقاط عناصرها الصحيحة]',
    draftText,
    'لا تكتفِ بالتحسين اللغوي. افحص المسودة نقطة نقطة بحثاً عن واقعة أو مستند أو دفع أو طلب مؤثر تم إغفاله، أو تناقض بين الوقائع والأسباب والطلبات، أو قفزة منطقية أو افتراض غير ثابت، أو ضعف في التكييف أو في تسلسل الواقعة ← الدليل ← القاعدة القانونية ← التطبيق ← النتيجة، أو استناد إلى مادة أو حكم أو رقم طعن غير مؤكد، أو مواضع تحتاج معلومة أو مستنداً إضافياً.',
    'أصلح ما يمكن إصلاحه اعتماداً على النص والمعلومات المتاحة فقط، ولا تخترع وقائع أو مستندات أو أحكاماً. لا تضف دفعاً أو ثغرة أو خطأً إجرائياً/موضوعياً إلا إذا أمكن ربطه بواقعة أو مستند محدد وبيان أثره؛ لا تفترض فوات ميعاد أو بطلان إعلان أو عدم اختصاص أو عدم قبول أو انعدام صفة/مصلحة أو تزويراً بلا سند فعلي.',
    'إذا كانت هناك علامة محددة تحتاج مراجعة، فاذكرها كنقطة تحقق لا كدفع ثابت. إذا كان التعديل يتطلب تحققاً خارجياً، ضع تنبيهاً واضحاً بدلاً من الاختلاق.',
    'في الطلبات الختامية: لا تؤلف طلبات جديدة لمجرد أن صياغتها تبدو قانونية. اربط كل طلب بالوقائع والدفوع والأسباب والنتيجة الموجودة في المسودة وبأي طلب أصلي أدخله المحامي. احذف أو عدّل فقط ما ثبت أنه غير متسق، ولا تضف طلباً جديداً بلا سند.',
    'حافظ على ديباجة المحامي وترويته واسمه واسم مكتبه وأي عناصر ثابتة من بصمته إذا كانت واضحة في المسودة أو سياق الخزنة؛ لا تحذفها باعتبارها بيانات قديمة، واحذف فقط بيانات القضية القديمة غير التابعة للقضية الحالية.',
    'لا تحذف نقطة مؤثرة لمجرد الاختصار، ولا تطل أو تكرر ما لا يحتاج إلى تفصيل. لا تضع «الأسانيد القانونية» أو «السند القانوني» كعنوان مستقل؛ أدخل القواعد القانونية في موضعها الطبيعي داخل الحجة. لا تعرض سلسلة التفكير الداخلية.',
    'أخرج أولاً توصية مهنية موجزة للمحامي بين العلامتين [[AMIN_STRATEGY]] و[[/AMIN_STRATEGY]]، وتقتصر على أهم نتيجة من التدقيق وأي مخاطرة أو نقص مؤثر وهل يلزم إجراء أو مستند إضافي. بعد ذلك أخرج النسخة القانونية المنقحة كاملة بين العلامتين [[AMIN_DOCUMENT]] و[[/AMIN_DOCUMENT]] دون مقدمة محادثية أو نص خارج النسخة.',
  ].join('\n');
}

function extractTaggedSection(raw: string, tag: string): string {
  const open = '[[' + tag + ']]';
  const close = '[[/' + tag + ']]';
  const start = raw.indexOf(open);
  if (start < 0) return '';
  const contentStart = start + open.length;
  const end = raw.indexOf(close, contentStart);
  if (end < 0) return '';
  return raw.slice(contentStart, end).trim();
}

function buildChatActionPrompt(payload: Record<string, unknown>): {
  prompt: string;
  mode: 'edit' | 'qa' | 'extract';
} {
  const actionMode = String(payload.actionMode || 'qa') as 'edit' | 'qa' | 'extract';
  const contextType = String(payload.contextType || 'draft');
  const currentResult = String(payload.currentResult || '');
  const userMessage = String(payload.userMessage || '');
  const facts = String(payload.facts || '');

  if (actionMode === 'edit') {
    return {
      mode: 'edit',
      prompt: [
        'أنت محرر مستندات قانونية مصرية. المطلوب تنفيذ تعديل موضعي على المستند الحالي دون إعادة كتابة المستند بالكامل.',
        '',
        '[طلب المحامي]',
        userMessage,
        '',
        '[المستند الحالي]',
        '"""',
        currentResult,
        '"""',
        '',
        'تعليمات إلزامية:',
        '1. حدد النص الموجود فعلياً الذي يجب تغييره.',
        '2. أعد النص القديم حرفياً كما يظهر في المستند، وأعد النص البديل المطلوب فقط.',
        '3. لا تعِد كتابة المستند كله، ولا تعدّل أي فقرة أخرى.',
        '4. لا تختلق وقائع أو أسماء أو مواد قانونية.',
        '5. إذا كان موضع التعديل غير واضح أو يتكرر، أعد الحالة unclear.',
        '6. إذا كانت هناك إضافة، اجعل oldText نصاً موجوداً وفريداً يسبق موضع الإضافة مباشرة، واجعل newText يحتوي النص الأصلي ثم الإضافة.',
        '7. إذا تطلب الطلب تعديلات متعددة أو إعادة صياغة شاملة لا يمكن تمثيلها باستبدال موضعي واحد، أعد unclear.',
        '8. أخرج JSON صالحاً فقط وفق الشكل:',
        '{"status":"ok","oldText":"النص الأصلي المطابق حرفياً","newText":"النص البديل"}',
        'أو عند عدم وضوح الموضع:',
        '{"status":"unclear","oldText":"","newText":""}',
        'ممنوع أي شرح خارج JSON.',
      ].join('\n'),
    };
  }

  const strategy = prepareLegalStrategy({
    task: 'refinement',
    facts,
    priorAnalysis: contextType === 'refutation' ? currentResult : '',
    priorDraft: contextType === 'draft' ? currentResult : '',
    customInstructions: userMessage,
  });
  const strategyContext = `[سياق الاستراتيجية القانونية للمحادثة]\n${strategy.context}\n\n`;

  if (actionMode === 'extract') {
    return {
      mode: 'extract',
      prompt: `${strategyContext}لديك النص القانوني التالي:
"""
${currentResult}
"""

طلب الاستخراج من المحامي:
"${userMessage}"

استخرج الجزء المطلوب بدقة وعرضه واضحاً ومنسقاً داخل الشات كما طلبه المحامي دون تحريف أو إضافة من خارج النص.`,
    };
  }

  return {
    mode: 'qa',
    prompt: `${strategyContext}أنت تجيب عن سؤال المحامي حول النتيجة أو القضية استناداً إلى النص التالي والوقائع المقدمة فقط دون اختلاق وقائع أو مواد غير متأكد منها:

النتيجة الحالية:
"""
${currentResult.slice(0, 12000)}
"""
${facts ? `\nالوقائع المرجعية:\n${facts.slice(0, 4000)}\n` : ''}
سؤال المحامي:
"${userMessage}"`,
  };
}

export function createServerTask(params: {
  type: ServerTaskType;
  title: string;
  caseId?: string;
  payload: Record<string, unknown>;
  steps?: Array<{
    id: string; label: string; fileId?: string; localFileId?: string; mimeType?: string;
    documentId?: string; documentName?: string; documentKind?: 'image' | 'pdf';
    pageNumber?: number; initialText?: string;
  }>;
}): ServerTask {
  const now = new Date().toISOString();
  const task: ServerTask = {
    id: `tsk_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    type: params.type,
    status: 'queued',
    title: params.title,
    caseId: params.caseId,
    payload: params.payload,
    steps: (params.steps || []).map((s) => {
      const { initialText, ...step } = s;
      return {
        ...step,
        status: initialText ? 'completed' as const : 'pending' as const,
        ...(initialText ? { extractedText: initialText } : {}),
      };
    }),
    currentStepIndex: 0,
    partialText: '',
    continuationCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  return persistTask(task);
}

/**
 * Executes ONE sequential step of a task (fits comfortably inside Vercel execution limits
 * and saves progress immediately so Refresh or interruptions never lose data).
 */
export interface TaskStepInputData {
  stepId: string;
  base64Data: string;
  mimeType: string;
}

export async function executeTaskNextStep(
  taskOrId: string | ServerTask,
  fileInputData?: TaskStepInputData,
): Promise<ServerTask> {
  const writeThrough = typeof taskOrId === 'string';
  const task = typeof taskOrId === 'string' ? getTaskById(taskOrId) : structuredClone(taskOrId);
  const taskId = typeof taskOrId === 'string' ? taskOrId : taskOrId.id;
  if (!task) {
    throw new Error('المهمة غير موجودة');
  }
  if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
    return task;
  }

  const saveProgress = (value: ServerTask) => persistTask(value, writeThrough);
  const controller = new AbortController();
  activeTaskControllers.set(taskId, controller);
  const { maxAutoContinuations } = getExecutionConfig();
  task.status = 'running';
  saveProgress(task);
  console.info('[AI_TASK_EXECUTION_START]', {
    taskId,
    taskType: task.type,
    stepCount: task.steps.length,
    continuationCount: task.continuationCount,
    at: new Date().toISOString(),
  });

  try {
    if (task.type === 'ocr_batch') {
      // Strictly sequential: process ONLY the current pending step
      const idx = task.steps.findIndex((s) => s.status === 'pending' || s.status === 'running');
      if (idx === -1) {
        const documents = buildOcrDocuments(task.steps);
        const combinedText = documents
          .map((document) => `--- ${document.name} ---\n${document.text}`)
          .join('\n\n');
        task.status = 'completed';
        task.result = { extractedText: combinedText, documents };
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — اكتمل استخراج النصوص',
          body: `تم استخراج النصوص من ${task.steps.length} ملف/صفحة بنجاح.`,
          taskId: task.id,
        });
        return task;
      }

      task.currentStepIndex = idx;
      const step = task.steps[idx];
      step.status = 'running';
      saveProgress(task);

      const fileData = fileInputData?.stepId === step.id
        ? {
            meta: { mimeType: fileInputData.mimeType },
            buffer: Buffer.from(fileInputData.base64Data, 'base64'),
          }
        : step.fileId
          ? getUploadedFile(step.fileId)
          : null;

      if (!fileData) {
        step.status = 'failed';
        step.error = step.fileId
          ? 'تعذر العثور على الملف المحفوظ على السيرفر'
          : 'الملف غير مرفق بمهمة المعالجة';
      } else {
        console.info('[OCR_FILE_LOOKUP]', {
          taskId,
          stepId: step.id,
          source: fileInputData?.stepId === step.id ? 'workflow-input' : 'server-file',
          at: new Date().toISOString(),
        });
        console.info('[OCR_FILE_FOUND]', { taskId, stepId: step.id, fileSize: fileData.buffer.length, mimeType: step.mimeType || fileData.meta.mimeType, at: new Date().toISOString() });
          console.info('[GEMINI_VISION_REQUEST_START]', { taskId, stepId: step.id, at: new Date().toISOString() });
          const ocrRes = await runVisionOcrStep({
            base64Data: fileData.buffer.toString('base64'),
            mimeType: step.mimeType || fileData.meta.mimeType,
            fileName: step.label,
            previousPartial: step.extractedText || '',
            keyOffset: idx + task.continuationCount,
            pageNumber: step.pageNumber,
            documentKind: step.documentKind,
            abortSignal: controller.signal,
          });
          assertTaskNotCancelled(taskId);

          assertTaskNotCancelled(taskId);
          console.info('[GEMINI_VISION_RESULT_RECEIVED]', { taskId, stepId: step.id, outputChars: ocrRes.text.length, completed: ocrRes.completed, model: ocrRes.modelUsed, at: new Date().toISOString() });
          const merged = smartMergeContinuation(
            step.extractedText || '',
            ocrRes.text
          );
          step.extractedText = cleanCompletionMarker(merged);
          console.info('[OCR_TEXT_STAGED]', { taskId, stepId: step.id, extractedChars: step.extractedText.length, at: new Date().toISOString() });

          if (!ocrRes.completed) {
            if (task.continuationCount < maxAutoContinuations) {
              task.continuationCount += 1;
              task.status = 'continuing';
              saveProgress(task);
              return task;
            }
            step.status = 'failed';
            step.error = 'لم يكتمل استخراج النص بعد استنفاد محاولات الاستكمال؛ لم تُعتمد النتيجة كاستخراج مكتمل.';
            task.status = 'failed';
            task.error = step.error;
            saveProgress(task);
            if (writeThrough) await sendPushToAll({
              title: 'أمين — تعذر إكمال استخراج النص',
              body: `تعذر إكمال استخراج ${step.label}. النتيجة الجزئية محفوظة للمراجعة.`,
              taskId: task.id,
            });
            return task;
          }

          step.status = 'completed';
          // Continuation budget is per OCR page, not shared across the batch.
          task.continuationCount = 0;
      }

      if (task.steps.some((s) => s.status === 'failed')) {
        task.status = 'failed';
        task.error = task.steps.filter((s) => s.status === 'failed').map((s) => `${s.label}: ${s.error || 'تعذر استخراج الملف'}`).join('؛ ');
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — تعذر إكمال استخراج بعض الملفات',
          body: 'تم حفظ النصوص المستخرجة، لكن توجد ملفات لم يكتمل استخراجها.',
          taskId: task.id,
        });
        return task;
      }

      const nextIdx = task.steps.findIndex((s) => s.status === 'pending');
      if (nextIdx === -1) {
        const documents = buildOcrDocuments(task.steps);
        const combinedText = documents
          .map((document) => `--- ${document.name} ---\n${document.text}`)
          .join('\n\n');
        task.status = 'completed';
        task.result = { extractedText: combinedText, documents };
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — اكتمل استخراج النصوص (OCR)',
          body: `تمت معالجة ${task.steps.length} ملف/صفحة بنجاح.`,
          taskId: task.id,
        });
      } else {
        task.currentStepIndex = nextIdx;
        task.status = 'continuing';
        saveProgress(task);
      }
      return task;
    }

    if (task.type === 'refutation') {
      const prompt = buildRefutationPrompt(task.payload);
      const res = await runGeneralTextStep({
        prompt,
        previousPartial: task.partialText,
        requireMarker: true,
        keyOffset: task.continuationCount,
        abortSignal: controller.signal,
      });
      assertTaskNotCancelled(taskId);

      task.partialText = smartMergeContinuation(task.partialText, res.text);

      if (!res.completed) {
        if (task.continuationCount < maxAutoContinuations) {
          task.continuationCount += 1;
          task.status = 'continuing';
          saveProgress(task);
          return task;
        }
        task.status = 'failed';
        task.error = 'توقّف التوليد قبل اكتمال النتيجة بعد استنفاد محاولات الاستكمال؛ تم حفظ النص الجزئي ولم يُعتمد كنتيجة نهائية.';
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — لم تكتمل المهمة',
          body: 'تم حفظ النص الجزئي، لكن تعذر اعتماد النتيجة كمكتملة. أعد المحاولة لاحقاً.',
          taskId: task.id,
        });
        return task;
      }

      const parsed = parseRefutationSections(task.partialText);
      task.status = 'completed';
      const factAudit = auditFactCompleteness(
        [{ label: 'الوقائع والمستندات المقدمة', text: String(task.payload.facts || '') }],
        parsed.analysis
      );
      const qualityIssues = inspectGeneratedArabicText(parsed.analysis);
      task.result = {
        analysis: parsed.analysis,
        factAudit,
        qualityIssues,
        workType: parsed.workType,
        draftingPrompt: parsed.draftingPrompt,
        modelUsed: res.modelUsed,
      };
      saveProgress(task);
      if (writeThrough) await sendPushToAll({
        title: 'أمين — اكتمل التفنيد القانوني',
        body: `تم إعداد تقرير التفنيد وتحديد العمل القانوني: ${parsed.workType}`,
        taskId: task.id,
      });
      return task;
    }

    if (task.type === 'legal_qualification') {
      const prompt = buildLegalQualificationPrompt(task.payload);
      const res = await runGeneralTextStep({
        prompt,
        previousPartial: task.partialText,
        requireMarker: true,
        keyOffset: task.continuationCount,
        abortSignal: controller.signal,
      });
      assertTaskNotCancelled(taskId);

      task.partialText = smartMergeContinuation(task.partialText, res.text);
      if (!res.completed) {
        if (task.continuationCount < maxAutoContinuations) {
          task.continuationCount += 1;
          task.status = 'continuing';
          saveProgress(task);
          return task;
        }
        task.status = 'failed';
        task.error = 'توقفت دراسة الموقف قبل اكتمالها؛ تم حفظ النص الجزئي ولم يُعتمد كتقرير نهائي.';
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — لم تكتمل دراسة الموقف',
          body: 'تم حفظ النص الجزئي، لكن تعذر اعتماد الدراسة كمكتملة.',
          taskId: task.id,
        });
        return task;
      }

      const completedText = cleanCompletionMarker(task.partialText);
      const recommendation = extractTaggedSection(completedText, 'AMIN_STRATEGY');
      const report = extractTaggedSection(completedText, 'AMIN_DOCUMENT') || completedText;
      task.status = 'completed';
      task.result = { recommendation, report, modelUsed: res.modelUsed };
      saveProgress(task);
      if (writeThrough) await sendPushToAll({
        title: 'أمين — اكتملت دراسة الموقف قبل التقاضي',
        body: 'أصبح تقرير دراسة الموقف والبدائل محفوظاً في ملف القضية.',
        taskId: task.id,
      });
      return task;
    }

    if (task.type === 'drafting') {
      const prompt = buildDraftingPrompt(task.payload);
      const res = await runGeneralTextStep({
        prompt,
        previousPartial: task.partialText,
        requireMarker: true,
        keyOffset: task.continuationCount,
      abortSignal: controller.signal,
    });
    assertTaskNotCancelled(taskId);

      task.partialText = smartMergeContinuation(task.partialText, res.text);

      if (!res.completed) {
        if (task.continuationCount < maxAutoContinuations) {
          task.continuationCount += 1;
          task.status = 'continuing';
          saveProgress(task);
          return task;
        }
        task.status = 'failed';
        task.error = 'توقّف التوليد قبل اكتمال النتيجة بعد استنفاد محاولات الاستكمال؛ تم حفظ النص الجزئي ولم يُعتمد كنتيجة نهائية.';
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — لم تكتمل المهمة',
          body: 'تم حفظ النص الجزئي، لكن تعذر اعتماد النتيجة كمكتملة. أعد المحاولة لاحقاً.',
          taskId: task.id,
        });
        return task;
      }

      const finalText = cleanCompletionMarker(task.partialText);
      task.status = 'completed';
      const factAudit = auditFactCompleteness(
        [{ label: 'الوقائع والمستندات المقدمة', text: String(task.payload.facts || '') }],
        finalText
      );
      const qualityIssues = inspectGeneratedArabicText(finalText);
      task.result = {
        draftText: finalText,
        factAudit,
        qualityIssues,
        workType: String(task.payload.workType || ''),
        modelUsed: res.modelUsed,
      };
      saveProgress(task);
      if (writeThrough) await sendPushToAll({
        title: 'أمين — اكتملت الصياغة القانونية',
        body: `تم إنجاز الصياغة المطلوبة وهي جاهزة للمراجعة والنقل إلى المحرر.`,
        taskId: task.id,
      });
      return task;
    }

    if (task.type === 'draft_review') {
      const prompt = buildDraftReviewPrompt(task.payload);
      const res = await runGeneralTextStep({
        prompt,
        previousPartial: task.partialText,
        requireMarker: true,
        keyOffset: task.continuationCount,
        abortSignal: controller.signal,
      });
      assertTaskNotCancelled(taskId);

      task.partialText = smartMergeContinuation(task.partialText, res.text);
      if (!res.completed) {
        if (task.continuationCount < maxAutoContinuations) {
          task.continuationCount += 1;
          task.status = 'continuing';
          saveProgress(task);
          return task;
        }
        task.status = 'failed';
        task.error = 'توقفت مراجعة المسودة قبل اكتمالها؛ تم حفظ النص الجزئي ولم يُعتمد كتقرير نهائي.';
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — لم تكتمل مراجعة المسودة',
          body: 'تم حفظ النص الجزئي، لكن تعذر اعتماد المراجعة كنسخة مكتملة.',
          taskId: task.id,
        });
        return task;
      }

      const completedText = cleanCompletionMarker(task.partialText);
      const recommendation = extractTaggedSection(completedText, 'AMIN_STRATEGY');
      const reviewedDraft = extractTaggedSection(completedText, 'AMIN_DOCUMENT');
      if (!reviewedDraft) {
        task.status = 'failed';
        task.error = 'انتهت المراجعة دون إرجاع نسخة منقحة كاملة؛ لم يتم استبدال المسودة الحالية.';
        saveProgress(task);
        return task;
      }
      const qualityIssues = inspectGeneratedArabicText(reviewedDraft);
      task.status = 'completed';
      task.result = {
        recommendation,
        reviewedDraft,
        reviewReport: recommendation || 'اكتملت مراجعة المسودة.',
        qualityIssues,
        workType: String(task.payload.workType || ''),
        modelUsed: res.modelUsed,
      };
      saveProgress(task);
      if (writeThrough) await sendPushToAll({
        title: 'أمين — اكتملت مراجعة المسودة القانونية',
        body: 'تم حفظ التوصية والنسخة المنقحة دون استبدال المسودة الأصلية تلقائياً.',
        taskId: task.id,
      });
      return task;
    }

    if (task.type === 'style_analysis') {
      const prompt = buildStyleAnalysisPrompt(task.payload);
      const res = await runGeneralTextStep({
        prompt,
        previousPartial: task.partialText,
        requireMarker: true,
        keyOffset: task.continuationCount,
        abortSignal: controller.signal,
      });      assertTaskNotCancelled(taskId);

      task.partialText = smartMergeContinuation(task.partialText, res.text);
      if (!res.completed) {
        if (task.continuationCount < maxAutoContinuations) {
          task.continuationCount += 1;
          task.status = 'continuing';
          saveProgress(task);
          return task;
        }
        task.status = 'failed';
        task.error = 'توقّف التوليد قبل اكتمال النتيجة بعد استنفاد محاولات الاستكمال؛ تم حفظ النص الجزئي ولم يُعتمد كنتيجة نهائية.';
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — لم تكتمل المهمة',
          body: 'تم حفظ النص الجزئي، لكن تعذر اعتماد النتيجة كمكتملة. أعد المحاولة لاحقاً.',
          taskId: task.id,
        });
        return task;
      }
      task.status = 'completed';
      task.result = { styleProfile: cleanCompletionMarker(task.partialText) };
      saveProgress(task);
      return task;
    }

    if (task.type === 'case_summary') {
      const prompt = buildCaseSummaryPrompt(task.payload);
      const res = await runGeneralTextStep({
        prompt,
        previousPartial: task.partialText,
        requireMarker: true,
        keyOffset: task.continuationCount,
        abortSignal: controller.signal,
      });      assertTaskNotCancelled(taskId);

      task.partialText = smartMergeContinuation(task.partialText, res.text);
      if (!res.completed) {
        if (task.continuationCount < maxAutoContinuations) {
          task.continuationCount += 1;
          task.status = 'continuing';
          saveProgress(task);
          return task;
        }
        task.status = 'failed';
        task.error = 'توقّف التوليد قبل اكتمال النتيجة بعد استنفاد محاولات الاستكمال؛ تم حفظ النص الجزئي ولم يُعتمد كنتيجة نهائية.';
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — لم تكتمل المهمة',
          body: 'تم حفظ النص الجزئي، لكن تعذر اعتماد النتيجة كمكتملة. أعد المحاولة لاحقاً.',
          taskId: task.id,
        });
        return task;
      }
      task.status = 'completed';
      task.result = { summary: cleanCompletionMarker(task.partialText) };
      saveProgress(task);
      return task;
    }

    if (task.type === 'chat_action') {
      const built = buildChatActionPrompt(task.payload);

      if (built.mode === 'edit') {
        const res = await runGeneralJsonStep({
          prompt: built.prompt,
          keyOffset: task.continuationCount,
          abortSignal: controller.signal,
        });
        assertTaskNotCancelled(taskId);

        let editData: any;
        try {
          const cleanJson = res.text
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/, '')
            .trim();
          editData = JSON.parse(cleanJson);
        } catch {
          throw new Error('تعذر قراءة التعديل المطلوب. لم يتم تغيير المستند.');
        }

        const currentResult = String(task.payload.currentResult || '');
        if (
          !editData ||
          editData.status !== 'ok' ||
          typeof editData.oldText !== 'string' ||
          typeof editData.newText !== 'string' ||
          !editData.oldText.length
        ) {
          throw new Error('لم أتمكن من تحديد موضع التعديل بدقة. حدد الجملة أو الفقرة المطلوب تغييرها.');
        }

        const firstIndex = currentResult.indexOf(editData.oldText);
        if (firstIndex < 0) {
          throw new Error('تعذر العثور على النص الأصلي المطابق داخل النتيجة؛ لم يتم إجراء أي تغيير.');
        }
        const secondIndex = currentResult.indexOf(editData.oldText, firstIndex + editData.oldText.length);
        if (secondIndex >= 0) {
          throw new Error('النص المطلوب تعديله متكرر داخل المستند. حدد الفقرة المقصودة بدقة؛ لم يتم إجراء أي تغيير.');
        }

        const updatedText =
          currentResult.slice(0, firstIndex) +
          editData.newText +
          currentResult.slice(firstIndex + editData.oldText.length);
        if (!updatedText.trim()) throw new Error('لا يمكن استبدال المستند بنتيجة فارغة.');

        task.result = {
          actionMode: 'edit',
          updatedText,
          reply: updatedText === currentResult
            ? 'النص المطلوب موجود بالفعل ولا يحتاج إلى تعديل.'
            : 'تم تنفيذ التعديل الموضعي المطلوب مع الحفاظ على بقية المستند حرفياً.',
        };
        task.status = 'completed';
        saveProgress(task);
        return task;
      }

      const res = await runGeneralTextStep({
        prompt: built.prompt,
        previousPartial: task.partialText,
        requireMarker: true,
        keyOffset: task.continuationCount,
        abortSignal: controller.signal,
      });
      assertTaskNotCancelled(taskId);

      task.partialText = smartMergeContinuation(task.partialText, res.text);
      if (!res.completed) {
        if (task.continuationCount < maxAutoContinuations) {
          task.continuationCount += 1;
          task.status = 'continuing';
          saveProgress(task);
          return task;
        }
        task.status = 'failed';
        task.error = 'توقّف التوليد قبل اكتمال النتيجة بعد استنفاد محاولات الاستكمال؛ تم حفظ النص الجزئي ولم يُعتمد كنتيجة نهائية.';
        saveProgress(task);
        if (writeThrough) await sendPushToAll({
          title: 'أمين — لم تكتمل المهمة',
          body: 'تم حفظ النص الجزئي، لكن تعذر اعتماد النتيجة كمكتملة. أعد المحاولة لاحقاً.',
          taskId: task.id,
        });
        return task;
      }

      const cleaned = cleanCompletionMarker(task.partialText);
      task.result = { actionMode: built.mode, reply: cleaned };
      task.status = 'completed';
      saveProgress(task);
      return task;
    }

    throw new Error('نوع المهمة غير مدعوم');
  } catch (err) {
    if (cancelledTaskIds.has(taskId) || controller.signal.aborted) {
      task.status = 'cancelled';
      task.error = 'تم إيقاف المهمة بواسطة المستخدم';
      saveProgress(task);
      return task;
    }
    task.status = 'failed';
    task.error = err instanceof Error ? err.message : 'حدث خطأ أثناء تنفيذ المهمة';
    console.error('[AI_TASK_EXECUTION_ERROR]', {
      taskId,
      taskType: task.type,
      message: task.error.slice(0, 350),
      at: new Date().toISOString(),
    });
    saveProgress(task);
    return task;
  } finally {
    if (activeTaskControllers.get(taskId) === controller) activeTaskControllers.delete(taskId);
  }
}

// Persistent Express background loop (runs sequentially when server stays alive locally)
let workerActive = false;

export function kickBackgroundWorker() {
  if (process.env.VERCEL === '1') return; // Vercel runs per-step via API calls
  if (workerActive) return;
  workerActive = true;

  void (async () => {
    try {
      while (true) {
        const all = listTasks();
        // Recover any task left in 'running' from an unexpected restart, or pick queued/continuing
        const nextTask = all
          .slice()
          .reverse()
          .find(
            (t) =>
              t.status === 'queued' ||
              t.status === 'continuing' ||
              t.status === 'running'
          );
        if (!nextTask) break;
        await executeTaskNextStep(nextTask.id);
      }
    } finally {
      workerActive = false;
    }
  })();
}
