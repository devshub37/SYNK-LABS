'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Github, GitPullRequest, MessageSquare, ChevronDown, ExternalLink } from 'lucide-react';

export default function GitHubDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 56, right: 16 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const repoUrl = process.env.NEXT_PUBLIC_GITHUB_REPO_URL || 'https://github.com/devshub37/SYNK-LABS';
  const issueUrl = `${repoUrl}/issues/new`;
  const prUrl = `${repoUrl}/pulls`;

  useEffect(() => {
    setMounted(true);
  }, []);

  const updatePosition = useCallback(() => {
    if (!buttonRef.current || typeof window === 'undefined') return;
    const rect = buttonRef.current.getBoundingClientRect();
    setMenuPos({
      top: rect.bottom + 8,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  }, []);

  // Close dropdown on outside click/tap or Escape, and keep position synced on scroll/resize
  useEffect(() => {
    if (!isOpen) return;

    updatePosition();

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    const handleViewportChange = () => {
      updatePosition();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange, { passive: true });
    window.addEventListener('scroll', handleViewportChange, { passive: true, capture: true });

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, { capture: true });
    };
  }, [isOpen, updatePosition]);

  const toggleDropdown = () => {
    if (!isOpen) {
      updatePosition();
    }
    setIsOpen((prev) => !prev);
  };

  return (
    <div className="relative inline-block text-left">
      {/* Dropdown Toggle Button */}
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleDropdown}
        className={`flex items-center gap-1.5 sm:gap-2 bg-surface border border-glass-border hover:bg-accent-light text-foreground px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-all cursor-pointer active:scale-95 shadow-xs ${
          isOpen ? 'border-accent bg-accent-light text-foreground' : ''
        }`}
        aria-haspopup="true"
        aria-expanded={isOpen}
      >
        <Github className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-accent" />
        <span className="hidden sm:inline">GitHub</span>
        <ChevronDown
          className={`w-3 h-3 sm:w-3.5 sm:h-3.5 opacity-60 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-accent' : ''
          }`}
        />
      </button>

      {/* Portaled Dropdown Menu so it renders above all headers, bars, and session cards */}
      {mounted &&
        isOpen &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              top: `${menuPos.top}px`,
              right: `${menuPos.right}px`,
              zIndex: 9999,
            }}
            className="w-56 rounded-2xl bg-surface border border-glass-border shadow-2xl overflow-hidden"
            role="menu"
          >
            <div className="p-1.5 flex flex-col gap-1">
              <a
                href={repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs sm:text-sm text-foreground hover:bg-accent-light hover:text-accent font-medium transition-all group"
                role="menuitem"
                onClick={() => setIsOpen(false)}
              >
                <span className="flex items-center gap-2.5">
                  <Github className="w-4 h-4 text-accent" />
                  <span>View Repository</span>
                </span>
                <ExternalLink className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 transition-all" />
              </a>

              <a
                href={issueUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs sm:text-sm text-foreground hover:bg-accent-light hover:text-accent font-medium transition-all group"
                role="menuitem"
                onClick={() => setIsOpen(false)}
              >
                <span className="flex items-center gap-2.5">
                  <MessageSquare className="w-4 h-4 text-accent" />
                  <span>Suggest & Report</span>
                </span>
                <ExternalLink className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 transition-all" />
              </a>

              <a
                href={prUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs sm:text-sm text-foreground hover:bg-accent-light hover:text-accent font-medium transition-all group"
                role="menuitem"
                onClick={() => setIsOpen(false)}
              >
                <span className="flex items-center gap-2.5">
                  <GitPullRequest className="w-4 h-4 text-accent" />
                  <span>Create & View PR</span>
                </span>
                <ExternalLink className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 transition-all" />
              </a>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
