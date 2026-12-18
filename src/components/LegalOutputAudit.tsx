import React from 'react';

interface LegalOutputAuditProps {
  factAudit?: {
    checked: number;
    found: number;
    coveragePercent: number;
    missing: Array<{ source: string; kind: string; value: string }>;
  };
  qualityIssues?: string[];
}

const ISSUE_LABELS: Record<string, string> = {
  'unexpected-latin-words': 'كلمات أجنبية غير متوقعة',
  'markdown-formatting-leak': 'علامات تنسيق غير مناسبة داخل المستند',
  'unfilled-template-placeholders': 'حقول أو بيانات نائبة غير مكتملة',
  'low-arabic-text-ratio': 'انخفاض نسبة النص العربي',
  'very-short-output': 'الناتج أقصر من المتوقع ويحتاج مراجعة',
  'cjk-text-detected': 'ظهور رموز أو كلمات آسيوية غير متوقعة',
};

export const LegalOutputAudit: React.FC<LegalOutputAuditProps> = ({
  factAudit,
  qualityIssues = [],
}) => {
  const hasFactAudit = Boolean(factAudit && factAudit.checked > 0);
  if (!hasFactAudit && qualityIssues.length === 0) return null;

  return (
    <aside className="rounded-lg border border-[#D8DEE8] bg-[#F8FAFC] p-3.5 space-y-2.5">
      <div className="text-xs font-bold text-[#0F2942]">
        مؤشرات المراجعة الآلية — يلزم التحقق البشري قبل اعتماد المستند
      </div>
      {hasFactAudit && (
        <div className="text-xs text-[#334155]">
          مطابقة مؤشرات الوقائع: {factAudit!.found} من {factAudit!.checked} ({factAudit!.coveragePercent}%).
          هذه مقارنة آلية للأسماء والأرقام والتواريخ المحتملة وليست حكمًا على اكتمال الوقائع قانونيًا.
        </div>
      )}
      {factAudit?.missing?.length ? (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#92400E]">مؤشرات لم تظهر مطابقتها في الناتج:</div>
          <ul className="list-disc pr-5 text-xs text-[#475569] space-y-1">
            {factAudit.missing.slice(0, 12).map((item, index) => (
              <li key={`${item.source}-${item.kind}-${item.value}-${index}`}>
                {item.value} <span className="text-[#64748B]">({item.source})</span>
              </li>
            ))}
          </ul>
          {factAudit.missing.length > 12 && (
            <div className="text-[11px] text-[#64748B]">
              توجد {factAudit.missing.length - 12} مؤشرات أخرى غير معروضة.
            </div>
          )}
        </div>
      ) : null}
      {qualityIssues.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#92400E]">ملاحظات تنسيق وجودة:</div>
          <ul className="list-disc pr-5 text-xs text-[#475569] space-y-1">
            {qualityIssues.map((issue) => (
              <li key={issue}>{ISSUE_LABELS[issue] || issue}</li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
};
