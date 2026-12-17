import React from 'react';
import { Mic, MicOff } from 'lucide-react';
import { useVoiceDictation } from '../hooks/useVoiceDictation';

interface VoiceMicButtonProps {
  onAppendText: (text: string) => void;
  className?: string;
}

export const VoiceMicButton: React.FC<VoiceMicButtonProps> = ({
  onAppendText,
  className = '',
}) => {
  const { isSupported, isListening, error, clearError, toggleListening } =
    useVoiceDictation(onAppendText);

  return (
    <div className={`inline-flex flex-col items-end ${className}`}>
      <button
        type="button"
        onClick={toggleListening}
        title={
          isSupported
            ? isListening
              ? 'إيقاف الإملاء الصوتي'
              : 'بدء الإملاء الصوتي بالميكروفون'
            : 'الإملاء الصوتي غير مدعوم في هذا المتصفح'
        }
        className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          isListening
            ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
            : 'bg-[#F1F5F9] text-[#0F2942] border border-[#CBD5E1] hover:bg-[#E2E8F0]'
        }`}
      >
        {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        <span>{isListening ? 'جاري الاستماع...' : 'إملاء صوتي'}</span>
      </button>
      {error && (
        <div className="mt-1 flex items-center gap-2 text-xs text-[#DC2626]">
          <span>{error}</span>
          <button
            type="button"
            onClick={clearError}
            className="underline hover:text-[#991B1B]"
          >
            إغلاق
          </button>
        </div>
      )}
    </div>
  );
};
