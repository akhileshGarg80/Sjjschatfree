import { Check, ListChecks, Plus, Send, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChecklistItem } from '../types';
import { generateMessageId } from '../utils/chatStorage';

interface ChecklistComposerModalProps {
  peerName: string;
  onSend: (title: string, items: ChecklistItem[]) => void;
  onClose: () => void;
}

export function ChecklistComposerModal({
  peerName,
  onSend,
  onClose,
}: ChecklistComposerModalProps) {
  const [title, setTitle] = useState('');
  const [itemInput, setItemInput] = useState('');
  const [items, setItems] = useState<ChecklistItem[]>([]);

  const itemInputRef = useRef<HTMLInputElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      itemInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const appendCurrentItem = () => {
    const clean = itemInput.trim().slice(0, 200);
    if (!clean) {
      itemInputRef.current?.focus();
      return;
    }
    const nextItem: ChecklistItem = {
      id: generateMessageId(),
      text: clean,
      checked: false,
      updatedAt: Date.now(),
    };
    setItems((prev) => [...prev, nextItem]);
    setItemInput('');
    window.requestAnimationFrame(() => {
      itemInputRef.current?.focus();
      if (listContainerRef.current) {
        listContainerRef.current.scrollTop = listContainerRef.current.scrollHeight;
      }
    });
  };

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    appendCurrentItem();
  };

  const handleToggleItem = (id: string) => {
    const ts = Date.now();
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, checked: !it.checked, updatedAt: ts } : it))
    );
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
    itemInputRef.current?.focus();
  };

  const pendingDraft = itemInput.trim().slice(0, 200);
  const totalReadyCount = items.length + (pendingDraft ? 1 : 0);
  const checkedCount = items.filter((it) => it.checked).length;

  const handleSend = () => {
    const finalItems = pendingDraft
      ? [
          ...items,
          {
            id: generateMessageId(),
            text: pendingDraft,
            checked: false,
            updatedAt: Date.now(),
          },
        ]
      : items;
    if (finalItems.length === 0) return;
    onSend(title.trim().slice(0, 60), finalItems);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create shared checklist"
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/65 p-3 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        style={{
          backgroundColor: 'var(--app-surface)',
          borderColor: 'var(--app-border)',
          color: 'var(--app-text)',
        }}
        className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          style={{ borderColor: 'var(--app-border)' }}
          className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-4"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
              <ListChecks className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display truncate text-base font-semibold leading-tight">
                Create List
              </h2>
              <p className="truncate text-xs text-[var(--app-text-muted)]">
                Shared with {peerName} · Both can tick &amp; untick
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close list creator"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Title + Quick Add Input */}
        <div className="shrink-0 space-y-3 px-5 pt-4 pb-3">
          <div>
            <label htmlFor="checklist-title-input" className="sr-only">
              List title
            </label>
            <input
              id="checklist-title-input"
              type="text"
              maxLength={60}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="List title (optional, e.g. Shopping)"
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="font-user-text h-10 w-full rounded-xl border px-3.5 text-sm placeholder:text-[var(--app-text-muted)]/75 outline-none focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/15"
            />
          </div>

          <form onSubmit={handleAddSubmit} className="flex items-center gap-2">
            <label htmlFor="checklist-item-input" className="sr-only">
              Add item to list
            </label>
            <input
              ref={itemInputRef}
              id="checklist-item-input"
              type="text"
              maxLength={200}
              enterKeyHint="next"
              value={itemInput}
              onChange={(e) => setItemInput(e.target.value)}
              placeholder="Type item name and press Add…"
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="font-user-text h-11 flex-1 rounded-xl border px-3.5 text-sm placeholder:text-[var(--app-text-muted)]/75 outline-none focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-400/15"
            />
            <button
              type="submit"
              disabled={!pendingDraft}
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-sm font-medium text-white transition-colors hover:bg-emerald-500 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add</span>
            </button>
          </form>
        </div>

        {/* Dynamic List Preview */}
        <div
          ref={listContainerRef}
          className="min-h-[140px] flex-1 overflow-y-auto px-5 pb-3"
        >
          {items.length === 0 ? (
            <div
              style={{
                backgroundColor: 'var(--app-surface-2)',
                borderColor: 'var(--app-border)',
              }}
              className="flex h-full min-h-[130px] flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-6 text-center"
            >
              <ListChecks
                className="h-6 w-6 text-[var(--app-text-muted)]/70"
                aria-hidden="true"
              />
              <p className="mt-2 text-xs font-medium text-[var(--app-text)]">
                Add items one by one
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--app-text-muted)]">
                Your list builds right here. Both you and {peerName} can tick or untick items.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1 pb-1 text-[11px] font-medium text-[var(--app-text-muted)]">
                <span>
                  {items.length} {items.length === 1 ? 'item' : 'items'}
                </span>
                {checkedCount > 0 && <span>{checkedCount} ticked</span>}
              </div>

              <ul className="space-y-1.5">
                {items.map((item, idx) => (
                  <li
                    key={item.id}
                    style={{
                      backgroundColor: 'var(--app-surface-2)',
                      borderColor: 'var(--app-border)',
                    }}
                    className="flex items-center gap-2 rounded-xl border px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleItem(item.id)}
                      aria-label={item.checked ? `Untick ${item.text}` : `Tick ${item.text}`}
                      aria-pressed={item.checked}
                      className="flex min-h-[36px] min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          item.checked
                            ? 'border-emerald-500 bg-emerald-500 text-white'
                            : 'border-[var(--app-text-muted)]/50 bg-transparent'
                        }`}
                      >
                        {item.checked && <Check className="h-3.5 w-3.5" strokeWidth={2.75} aria-hidden="true" />}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-[var(--app-text-muted)]">
                        {idx + 1}.
                      </span>
                      <span
                        className={`font-user-text min-w-0 flex-1 break-words text-sm ${
                          item.checked
                            ? 'text-[var(--app-text-muted)] line-through'
                            : 'text-[var(--app-text)]'
                        }`}
                      >
                        {item.text}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemoveItem(item.id)}
                      aria-label={`Remove ${item.text}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--app-text-muted)] transition-colors hover:bg-rose-500/15 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          style={{ borderColor: 'var(--app-border)' }}
          className="flex shrink-0 items-center justify-between gap-3 border-t px-5 py-3.5"
        >
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-xl px-4 text-sm font-medium text-[var(--app-text-muted)] transition-colors hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={totalReadyCount === 0}
            onClick={handleSend}
            className="flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-5 text-sm font-semibold text-white transition-opacity hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>
              Send list{totalReadyCount > 0 ? ` (${totalReadyCount})` : ''}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
