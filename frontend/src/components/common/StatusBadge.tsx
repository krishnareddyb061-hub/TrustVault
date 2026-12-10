import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'

export type SemanticTone = 'navy' | 'royal' | 'cyan' | 'success' | 'warning' | 'danger' | 'neutral'

const TONE_CLASSES: Record<SemanticTone, string> = {
  navy: 'border-[#101B35]/20 bg-[#101B35] text-white',
  royal: 'border-[#3157D5]/25 bg-[#EBF0FB] text-[#3157D5]',
  cyan: 'border-[#36C5F0]/40 bg-[#E6F6FD] text-[#0E6A88]',
  success: 'border-[#16A36A]/30 bg-[#ECFDF3] text-[#117A4F]',
  warning: 'border-[#F2A93B]/40 bg-[#FEF6E7] text-[#9A5F0A]',
  danger: 'border-[#DC4555]/30 bg-[#FEEBEE] text-[#B42334]',
  neutral: 'border-[#DCE3F0] bg-[#F5F7FB] text-[#69758A]',
}

export function StatusBadge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: SemanticTone
  children: ReactNode
  className?: string
}) {
  return (
    <Badge
      variant="outline"
      className={`font-medium tracking-tight ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </Badge>
  )
}
