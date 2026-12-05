"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";

type Props = {
  kind: "library" | "share" | "reader" | "quiz";
  fullText?: boolean;
  icon?: ReactNode;
  title: string;
  contentKey: string | number;
  onClose: () => void;
  onBack?: () => void;
  children: ReactNode;
};

export function FeedPanel({ kind, fullText, icon, title, contentKey, onClose, onBack, children }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const pressedBackdrop = useRef(false);
  const headingId = useId();
  useEffect(() => {
    const el = modal.current;
    const opener = document.activeElement;
    if (el) el.showModal();
    const focusTarget = fullText ? scrollArea.current : closeButton.current;
    focusTarget?.focus({ preventScroll: true });
    return () => {
      el?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [fullText]);

  return <dialog ref={modal} className="or-dialog" data-panel={kind} data-fulltext={fullText || undefined} aria-labelledby={headingId} id="or-panel"
    onCancel={e => { e.preventDefault(); onClose(); }}
    onPointerDown={e => { pressedBackdrop.current = e.target === e.currentTarget; }}
    onClick={e => { if (pressedBackdrop.current && e.target === e.currentTarget) onClose(); }}>
    <header className="or-panel-head">
      {onBack && <button aria-label="返回" onClick={onBack}><ArrowLeft size={17} /></button>}
      {icon && <span className="or-panel-icon" aria-hidden="true">{icon}</span>}
      <h2 id={headingId}>{title}</h2>
      <button ref={closeButton} aria-label="关闭" onClick={onClose}><X size={18} /></button>
    </header>
    <div key={contentKey} ref={scrollArea} tabIndex={fullText ? -1 : undefined} className="or-panel-body">{children}</div>
  </dialog>;
}
