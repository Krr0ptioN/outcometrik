'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../utils/cn';
import type { ShellNavItem } from './app-shell.types';

export interface SidebarSectionGroup {
  section: string;
  items: ShellNavItem[];
}

/** Route-aware section accordion used by the expanded workspace sidebar. */
export function SidebarSections({
  groups,
  activeSection,
  mode = 'always-visible',
  compact = false,
  renderItem,
}: {
  groups: SidebarSectionGroup[];
  activeSection?: string;
  mode?: 'always-visible' | 'accordion';
  compact?: boolean;
  renderItem: (item: ShellNavItem, compact: boolean) => ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const instanceId = useId();
  const firstSection = groups[0]?.section ?? '';
  const [openSection, setOpenSection] = useState(activeSection ?? firstSection);

  useEffect(() => {
    if (activeSection) setOpenSection(activeSection);
  }, [activeSection]);

  if (compact) {
    return (
      <div className="flex flex-col gap-4">
        {groups.map((group) => (
          <nav
            key={group.section}
            aria-label={group.section}
            className="flex flex-col gap-0.5"
            data-slot="role-sidebar-nav"
          >
            {group.items.map((item) => renderItem(item, true))}
          </nav>
        ))}
      </div>
    );
  }

  if (mode === 'always-visible') {
    return (
      <div className="flex flex-col gap-4">
        {groups.map((group) => (
          <div key={group.section} className="space-y-1">
            <p className="px-2.5 pb-0.5 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
              {group.section}
            </p>
            <nav
              aria-label={group.section}
              className="flex flex-col gap-0.5"
              data-slot="role-sidebar-nav"
            >
              {group.items.map((item) => renderItem(item, false))}
            </nav>
          </div>
        ))}
      </div>
    );
  }

  return (
    <nav aria-label="Workspace" className="relative pl-4">
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-px bg-sidebar-border"
      />
      <div className="flex flex-col">
        {groups.map((group) => {
          const open = group.section === openSection;
          const containsCurrentPage = group.section === activeSection;
          const panelId = `${instanceId}-sidebar-section-${group.section
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')}`;

          return (
            <section key={group.section} className="relative">
              {open && (
                <span
                  aria-hidden="true"
                  className="absolute top-2.5 -left-[17px] h-5 w-[3px] rounded-full bg-[var(--accent-primary)]"
                />
              )}
              <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                aria-label={
                  containsCurrentPage && !open
                    ? `${group.section}, contains current page`
                    : group.section
                }
                onClick={() => setOpenSection(group.section)}
                className={cn(
                  'flex h-11 w-full items-center justify-between gap-2 rounded-md text-left text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  open
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-muted-foreground hover:text-foreground',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{group.section}</span>
                  {containsCurrentPage && !open && (
                    <span
                      aria-hidden="true"
                      className="size-1.5 shrink-0 rounded-full bg-[var(--accent-primary)]"
                    />
                  )}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
                    open && 'rotate-180',
                  )}
                />
              </button>
              <AnimatePresence initial={false}>
                {open && (
                  <motion.div
                    id={panelId}
                    key={group.section}
                    initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={
                      reduceMotion
                        ? { opacity: 0, transition: { duration: 0 } }
                        : { height: 0, opacity: 0 }
                    }
                    transition={{
                      duration: reduceMotion ? 0 : 0.16,
                      ease: 'easeOut',
                    }}
                    className="overflow-hidden"
                  >
                    <nav
                      aria-label={group.section}
                      className="mb-2 flex flex-col gap-0.5 border-l border-sidebar-border/70 pl-2"
                      data-slot="role-sidebar-nav"
                    >
                      {group.items.map((item) => renderItem(item, false))}
                    </nav>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          );
        })}
      </div>
    </nav>
  );
}
