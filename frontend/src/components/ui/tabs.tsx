import type { ReactNode } from 'react'

export interface TabOption {
  id: string
  label: string
  badge?: number | string
  icon?: ReactNode
}

export function PillTabs({
  tabs,
  activeId,
  onChange,
  className = '',
}: {
  tabs: TabOption[]
  activeId: string
  onChange: (id: string) => void
  className?: string
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-[#DCE3F0] bg-[#F5F7FB] p-1 ${className}`}
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-all ${
              active
                ? 'bg-white text-[#101B35] shadow-xs ring-1 ring-[#DCE3F0]'
                : 'text-[#69758A] hover:text-[#18243A]'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.badge !== undefined ? (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                  active
                    ? 'bg-[#EBF0FB] text-[#3157D5]'
                    : 'bg-[#E5EBF5] text-[#69758A]'
                }`}
              >
                {tab.badge}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
