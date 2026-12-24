import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ReactNode } from 'react';

type AlertVariant = 'success' | 'danger' | 'warning' | 'info';

const STYLES: Record<AlertVariant, { box: string; icon: string; Icon: typeof Info }> = {
  success: {
    box: 'border-kb-success-border bg-kb-success-bg text-kb-success',
    icon: 'text-kb-success',
    Icon: CheckCircle2,
  },
  danger: {
    box: 'border-kb-danger-border bg-kb-danger-bg text-kb-danger',
    icon: 'text-kb-danger',
    Icon: XCircle,
  },
  warning: {
    box: 'border-kb-warning-border bg-kb-warning-bg text-kb-warning',
    icon: 'text-kb-warning',
    Icon: AlertTriangle,
  },
  info: {
    box: 'border-kb-info-border bg-kb-info-bg text-kb-info',
    icon: 'text-kb-info',
    Icon: Info,
  },
};

export function Alert({
  variant = 'info',
  children,
  className,
  role,
}: {
  variant?: AlertVariant;
  children: ReactNode;
  className?: string;
  role?: 'alert' | 'status';
}) {
  const { box, icon, Icon } = STYLES[variant];
  return (
    <div
      role={role ?? (variant === 'danger' ? 'alert' : 'status')}
      className={cn(
        'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm',
        box,
        className
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', icon)} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
