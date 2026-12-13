import { X } from 'lucide-react';

interface SuccessNoticeProps {
  message: string | null;
  onDismiss: () => void;
}

// Green success message with a close button. Use it with hooks/useNotice.ts, which hides it by itself
export function SuccessNotice({ message, onDismiss }: SuccessNoticeProps) {
  if (!message) return null;
  return (
    <div
      role="status"
      className="flex items-start justify-between gap-3 p-3 bg-emerald-50 border border-emerald-300 rounded-lg text-sm text-emerald-800"
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss message"
        className="shrink-0 rounded p-0.5 text-emerald-700 hover:bg-emerald-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}
