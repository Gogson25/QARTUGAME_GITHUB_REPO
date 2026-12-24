import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ClipboardPaste,
  Copy,
  Eraser,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { InterfaceLang, TranslationEntry } from '../shared/types';

export interface ContextMenuState {
  x: number;
  y: number;
  targetEl: HTMLInputElement | HTMLTextAreaElement | null;
  selectionStart: number;
  selectionEnd: number;
  selectedWindowText: string;
  readOnlyText?: string;
  containerEl?: HTMLElement | null;
  entry?: TranslationEntry;
  isTranslationField?: boolean;
  onApplyValue?: (nextValue: string) => void;
}

interface EditorContextMenuProps {
  lang: InterfaceLang;
  menu: ContextMenuState | null;
  canCustomUndo?: boolean;
  canCustomRedo?: boolean;
  onCustomUndo?: () => void;
  onCustomRedo?: () => void;
  onEntryAction?: (
    action: 'copy_original' | 'copy_translation' | 'paste_translation' | 'clear_translation',
    entry: TranslationEntry,
    clipboardText?: string,
  ) => void;
  onClose: () => void;
}

async function readUtf8Clipboard(): Promise<string> {
  if (typeof window !== 'undefined' && window.qartuAPI?.clipboardReadText) {
    try {
      return await window.qartuAPI.clipboardReadText();
    } catch {
      // Fallback to navigator.clipboard
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  }
  return '';
}

export async function writeUtf8Clipboard(text: string): Promise<boolean> {
  if (typeof window !== 'undefined' && window.qartuAPI?.clipboardWriteText) {
    try {
      const ok = await window.qartuAPI.clipboardWriteText(text);
      if (ok) return true;
    } catch {
      // Fallback to navigator.clipboard
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function updateEditableElement(
  el: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string,
  caretPos: number,
  onApplyValue?: (next: string) => void,
) {
  if (onApplyValue) {
    onApplyValue(nextValue);
  } else {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(el, nextValue);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  window.requestAnimationFrame(() => {
    try {
      el.focus();
      el.setSelectionRange(caretPos, caretPos);
    } catch {
      // ignore selection failures on unmounted elements
    }
  });
}

export function buildContextMenuFromEvent(
  e: React.MouseEvent,
  options?: {
    entry?: TranslationEntry;
    isTranslationField?: boolean;
    readOnlyText?: string;
    onApplyValue?: (nextValue: string) => void;
  },
): ContextMenuState {
  e.preventDefault();
  e.stopPropagation();
  if (typeof window !== 'undefined' && window.qartuAPI?.contextMenuClaimCustom) {
    window.qartuAPI.contextMenuClaimCustom();
  }
  const target = e.target;
  const editable =
    target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement ? target : null;
  const selectionStart = editable ? (editable.selectionStart ?? 0) : 0;
  const selectionEnd = editable ? (editable.selectionEnd ?? 0) : 0;
  const selectedWindowText =
    typeof window !== 'undefined' ? (window.getSelection()?.toString() ?? '') : '';

  return {
    x: e.clientX,
    y: e.clientY,
    targetEl: editable,
    selectionStart,
    selectionEnd,
    selectedWindowText,
    containerEl: !editable && e.currentTarget instanceof HTMLElement ? e.currentTarget : null,
    readOnlyText: options?.readOnlyText,
    entry: options?.entry,
    isTranslationField: options?.isTranslationField,
    onApplyValue: options?.onApplyValue,
  };
}

export function EditorContextMenu({
  lang,
  menu,
  canCustomUndo = false,
  canCustomRedo = false,
  onCustomUndo,
  onCustomRedo,
  onEntryAction,
  onClose,
}: EditorContextMenuProps) {
  const isKa = lang === 'ka';
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [hasClipboardText, setHasClipboardText] = useState(false);

  useLayoutEffect(() => {
    if (!menu) return;
    const width = menuRef.current?.offsetWidth ?? 248;
    const height = menuRef.current?.offsetHeight ?? 320;
    const left = Math.max(8, Math.min(menu.x, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(menu.y, window.innerHeight - height - 8));
    setPos({ left, top });
    void readUtf8Clipboard().then((clip) => {
      setHasClipboardText(Boolean(clip && clip.trim().length > 0));
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const el = menu.targetEl;
  const isEditable = Boolean(el && !el.readOnly && !el.disabled);
  const selectedEditableText =
    el && menu.selectionEnd > menu.selectionStart
      ? el.value.slice(menu.selectionStart, menu.selectionEnd)
      : '';
  const hasSelection = Boolean(selectedEditableText || menu.selectedWindowText);
  const hasCopyable = Boolean(selectedEditableText || menu.selectedWindowText || menu.readOnlyText || el?.value);

  const handleUndo = () => {
    if (menu.isTranslationField && canCustomUndo && onCustomUndo) {
      onCustomUndo();
    } else if (el && isEditable) {
      el.focus();
      document.execCommand('undo');
    } else if (canCustomUndo && onCustomUndo) {
      onCustomUndo();
    }
    onClose();
  };

  const handleRedo = () => {
    if (menu.isTranslationField && canCustomRedo && onCustomRedo) {
      onCustomRedo();
    } else if (el && isEditable) {
      el.focus();
      document.execCommand('redo');
    } else if (canCustomRedo && onCustomRedo) {
      onCustomRedo();
    }
    onClose();
  };

  const handleCut = async () => {
    if (!el || !isEditable || !selectedEditableText) {
      onClose();
      return;
    }
    await writeUtf8Clipboard(selectedEditableText);
    const nextValue = el.value.slice(0, menu.selectionStart) + el.value.slice(menu.selectionEnd);
    updateEditableElement(el, nextValue, menu.selectionStart, menu.onApplyValue);
    onClose();
  };

  const handleCopy = async () => {
    const text =
      selectedEditableText ||
      menu.selectedWindowText ||
      el?.value ||
      menu.readOnlyText ||
      '';
    if (text) {
      await writeUtf8Clipboard(text);
    }
    onClose();
  };

  const handlePaste = async () => {
    if (!el || !isEditable) {
      onClose();
      return;
    }
    const clipText = await readUtf8Clipboard();
    if (!clipText) {
      onClose();
      return;
    }
    const nextValue =
      el.value.slice(0, menu.selectionStart) + clipText + el.value.slice(menu.selectionEnd);
    const caret = menu.selectionStart + clipText.length;
    updateEditableElement(el, nextValue, caret, menu.onApplyValue);
    onClose();
  };

  const handleDelete = () => {
    if (!el || !isEditable || menu.selectionEnd <= menu.selectionStart) {
      onClose();
      return;
    }
    const nextValue = el.value.slice(0, menu.selectionStart) + el.value.slice(menu.selectionEnd);
    updateEditableElement(el, nextValue, menu.selectionStart, menu.onApplyValue);
    onClose();
  };

  const handleSelectAll = () => {
    if (el) {
      el.focus();
      el.setSelectionRange(0, el.value.length);
    } else if (menu.containerEl && window.getSelection) {
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(menu.containerEl);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } else {
      document.execCommand('selectAll');
    }
    onClose();
  };

  const itemCls =
    'flex w-full items-center justify-between gap-4 rounded-md px-2.5 py-1.5 text-left text-xs text-[var(--qg-text-secondary)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent';

  return (
    <div
      ref={menuRef}
      style={{ left: pos.left, top: pos.top }}
      role="menu"
      className="fixed z-50 w-60 rounded-xl border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] p-1.5 shadow-[var(--qg-shadow-elevated)]"
      onContextMenu={(ev) => ev.preventDefault()}
    >
      {isEditable && (
        <>
          <button type="button" onClick={handleUndo} className={itemCls}>
            <span className="flex items-center gap-2">
              <Undo2 className="h-3.5 w-3.5 text-[var(--qg-text-muted)]" />
              <span>{isKa ? 'დაბრუნება (Undo)' : 'Undo'}</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">Ctrl+Z</span>
          </button>
          <button type="button" onClick={handleRedo} className={itemCls}>
            <span className="flex items-center gap-2">
              <Redo2 className="h-3.5 w-3.5 text-[var(--qg-text-muted)]" />
              <span>{isKa ? 'გამეორება (Redo)' : 'Redo'}</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">Ctrl+Y</span>
          </button>
          <div className="my-1 border-t border-[var(--qg-border)]" />
        </>
      )}

      {isEditable && (
        <button
          type="button"
          onClick={() => void handleCut()}
          disabled={!selectedEditableText}
          className={itemCls}
        >
          <span className="flex items-center gap-2">
            <Scissors className="h-3.5 w-3.5 text-[var(--qg-text-muted)]" />
            <span>{isKa ? 'ამოჭრა (Cut)' : 'Cut'}</span>
          </span>
          <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">Ctrl+X</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => void handleCopy()}
        disabled={!hasCopyable}
        className={itemCls}
      >
        <span className="flex items-center gap-2">
          <Copy className="h-3.5 w-3.5 text-[var(--qg-text-muted)]" />
          <span>{isKa ? 'კოპირება (Copy)' : 'Copy'}</span>
        </span>
        <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">Ctrl+C</span>
      </button>

      {isEditable && (
        <>
          <button
            type="button"
            onClick={() => void handlePaste()}
            disabled={!hasClipboardText}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <ClipboardPaste className="h-3.5 w-3.5 text-[var(--qg-text-muted)]" />
              <span>{isKa ? 'ჩასმა (Paste)' : 'Paste'}</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">Ctrl+V</span>
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={!hasSelection}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <Trash2 className="h-3.5 w-3.5 text-[var(--qg-text-muted)]" />
              <span>{isKa ? 'წაშლა (Delete)' : 'Delete'}</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">Del</span>
          </button>
        </>
      )}

      <button type="button" onClick={handleSelectAll} className={itemCls}>
        <span className="pl-5">{isKa ? 'ყველას მონიშვნა' : 'Select All'}</span>
        <span className="font-mono text-[10px] text-[var(--qg-text-muted)]">Ctrl+A</span>
      </button>

      {menu.entry && onEntryAction && (
        <>
          <div className="my-1 border-t border-[var(--qg-border)]" />
          <div className="px-2.5 py-0.5 text-[10px] font-medium text-[var(--qg-text-muted)]">
            {isKa ? 'ლოკალიზაცია' : 'Localization'}
          </div>
          <button
            type="button"
            onClick={async () => {
              await writeUtf8Clipboard(menu.entry!.sourceText);
              onEntryAction('copy_original', menu.entry!);
              onClose();
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <Copy className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'ორიგინალი ტექსტის კოპირება' : 'Copy Original Text'}</span>
            </span>
          </button>
          <button
            type="button"
            disabled={!menu.entry.translatedText}
            onClick={async () => {
              await writeUtf8Clipboard(menu.entry!.translatedText);
              onEntryAction('copy_translation', menu.entry!);
              onClose();
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <Copy className="h-3.5 w-3.5 text-[var(--qg-success)]" />
              <span>{isKa ? 'ქართული თარგმანის კოპირება' : 'Copy Georgian Translation'}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const clip = await readUtf8Clipboard();
              if (clip) {
                onEntryAction('paste_translation', menu.entry!, clip);
              }
              onClose();
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <ClipboardPaste className="h-3.5 w-3.5 text-[var(--qg-accent-soft)]" />
              <span>{isKa ? 'თარგმანში ჩასმა' : 'Paste into Translation'}</span>
            </span>
          </button>
          <button
            type="button"
            disabled={!menu.entry.translatedText}
            onClick={() => {
              onEntryAction('clear_translation', menu.entry!);
              onClose();
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2 text-[var(--qg-error)]">
              <Eraser className="h-3.5 w-3.5 text-[var(--qg-error)]" />
              <span>{isKa ? 'თარგმანის გასუფთავება' : 'Clear Translation'}</span>
            </span>
          </button>
        </>
      )}
    </div>
  );
}
