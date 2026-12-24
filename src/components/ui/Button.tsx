import { forwardRef } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingText?: string;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-kb-primary text-kb-on-primary shadow-sm hover:bg-kb-primary-hover',
  secondary:
    'border border-kb-border-strong bg-kb-surface text-kb-fg shadow-sm hover:border-kb-border-accent hover:bg-kb-elevated',
  ghost: 'text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg',
  danger: 'border border-kb-danger-border bg-kb-danger-bg text-kb-danger hover:border-kb-danger',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] px-3.5 text-sm',
  md: 'min-h-[44px] px-4 text-sm',
  lg: 'min-h-[48px] px-5 text-base',
  icon: 'h-11 w-11 p-0',
};

/**
 * Shared button primitive with consistent height, focus ring, pressed feedback
 * and a non-layout-shifting loading state.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    children,
    variant = 'primary',
    size = 'md',
    className,
    loading = false,
    loadingText,
    disabled,
    type = 'button',
    ...props
  },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex cursor-pointer touch-manipulation select-none items-center justify-center gap-2 whitespace-nowrap rounded-lg font-semibold leading-none transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg',
        'active:scale-[0.98] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-55',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    >
      {loading ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {loadingText ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
});
