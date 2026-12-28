import React from 'react';

interface ConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm?: (() => void) | null;
  title: string;
  message: string;
  isDestructive?: boolean;
}

export default function ConfirmModal({ isOpen, onClose, onConfirm, title, message, isDestructive = false }: ConfirmModalProps) {
  if (!isOpen) return null;

  // If no onConfirm function is passed, treat it as a simple "Alert" (OK button only)
  const isAlert = !onConfirm;

  return (
    // z-[60]: above BottomSheet's z-[55] -- HistoryView's edit sheet can have this alert
    // open on top of it (e.g. "Missing Data" on save), and as the only OK/Cancel affordance
    // in that state, it must win the stacking order over the sheet's own backdrop. Still
    // below the toast/banner layer (z-[70]).
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[60] flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-surface-raised border border-border-subtle w-full max-w-xs rounded-card shadow-2xl overflow-hidden transform transition-all scale-100">
        
        <div className="p-6 text-center">
          {/* Icon */}
          <div className={`mx-auto w-12 h-12 rounded-full flex items-center justify-center mb-4 ${isDestructive ? 'bg-danger-deep/20 text-danger-strong' : 'bg-accent-deep/20 text-accent-light'}`}>
            {isDestructive ? (
               <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>
            ) : (
               <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
            )}
          </div>

          <h3 className="text-lg font-bold text-white mb-2">{title}</h3>
          <p className="text-sm text-text-tertiary">{message}</p>
        </div>

        {/* Buttons */}
        <div className="flex border-t border-border-pill">
          {isAlert ? (
            // Alert Mode: Single OK Button
            <button 
                onClick={onClose}
                className="w-full py-3 text-sm font-bold text-button-text hover:bg-border-pill hover:text-white transition"
            >
                OK
            </button>
          ) : (
            // Confirm Mode: Cancel / Confirm Buttons
            <>
                <button 
                    onClick={onClose}
                    className="flex-1 py-3 text-sm font-bold text-text-tertiary hover:bg-border-pill hover:text-white transition"
                >
                    Cancel
                </button>
                <div className="w-px bg-border-pill"></div>
                <button 
                    onClick={() => { onConfirm?.(); onClose(); }}
                    className={`flex-1 py-3 text-sm font-bold transition ${
                        isDestructive 
                        ? 'text-danger-strong hover:bg-danger-deep/20' 
                        : 'text-accent-light hover:bg-accent-deep/20'
                    }`}
                >
                    Confirm
                </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}