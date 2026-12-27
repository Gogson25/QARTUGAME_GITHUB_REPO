import React, { useEffect } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Search, X } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'qg-btn-primary',
  secondary:
    'border border-[var(--qg-border-strong)] bg-[var(--qg-elevated)] text-[var(--qg-text)] hover:bg-[var(--qg-hover)]',
  ghost:
    'border border-transparent bg-transparent text-[var(--qg-text-secondary)] hover:bg-[var(--qg-elevated)] hover:text-[var(--qg-text)]',
  subtle:
    'border border-[var(--qg-accent)]/30 bg-[var(--qg-accent)]/12 text-[var(--qg-accent-soft)] hover:bg-[var(--qg-accent)]/20',
  danger:
    'border border-[var(--qg-error)]/35 bg-[var(--qg-error)]/12 text-[var(--qg-error)] hover:bg-[var(--qg-error)]/20',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-[11px] rounded-md gap-1.5',
  sm: 'h-8 px-3 text-xs rounded-md gap-1.5',
  md: 'h-8.5 px-3.5 text-xs rounded-lg gap-2',
  lg: 'h-9.5 px-4.5 text-[13px] rounded-lg gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  leftIcon,
  rightIcon,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center font-medium transition-all duration-150 whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-45 ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
    >
      {leftIcon}
      <span>{children}</span>
      {rightIcon}
    </button>
  );
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'xs' | 'sm' | 'md';
  active?: boolean;
}

export function IconButton({ size = 'sm', active = false, className = '', children, ...rest }: IconButtonProps) {
  const sizeCls = size === 'xs' ? 'h-7 w-7' : size === 'md' ? 'h-8.5 w-8.5' : 'h-8 w-8';
  return (
    <button
      {...rest}
      className={`inline-flex shrink-0 items-center justify-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${sizeCls} ${
        active
          ? 'border-[var(--qg-accent)]/45 bg-[var(--qg-accent)]/14 text-[var(--qg-accent-soft)]'
          : 'border-[var(--qg-border)] bg-[var(--qg-elevated)] text-[var(--qg-text-secondary)] hover:border-[var(--qg-border-strong)] hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]'
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Panel({
  className = '',
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`qg-panel ${className}`}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  className = '',
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-end justify-between gap-4 border-b border-[var(--qg-border)] pb-3.5 ${className}`}>
      <div className="min-w-0 space-y-1">
        <h1 className="font-[var(--font-display)] text-lg font-semibold tracking-tight text-[var(--qg-text)] sm:text-xl">
          {title}
        </h1>
        {subtitle && <div className="max-w-3xl text-xs leading-relaxed text-[var(--qg-text-secondary)]">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

interface SearchInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  onClear?: () => void;
}

export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  { value, onClear, className = '', ...rest },
  ref,
) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--qg-text-muted)]" />
      <input
        ref={ref}
        value={value}
        {...rest}
        className="h-8 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] pl-8 pr-8 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none"
      />
      {Boolean(value) && onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
});

export function Input({ className = '', ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...rest}
      className={`h-8 w-full rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-3 text-xs text-[var(--qg-text)] placeholder:text-[var(--qg-text-muted)] focus:border-[var(--qg-accent)] focus:outline-none ${className}`}
    />
  );
}

export function Select({ className = '', children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...rest}
      className={`h-8 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] px-2.5 text-xs text-[var(--qg-text)] focus:border-[var(--qg-accent)] focus:outline-none ${className}`}
    >
      {children}
    </select>
  );
}

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  count?: number;
  icon?: React.ReactNode;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className = '',
}: {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-lg border border-[var(--qg-border)] bg-[var(--qg-canvas)] p-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-[var(--qg-elevated)] text-[var(--qg-text)]'
                : 'text-[var(--qg-text-muted)] hover:text-[var(--qg-text)]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span className="font-mono text-[10px] tabular-nums opacity-75">{opt.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ProgressBar({
  value,
  tone = 'accent',
  heightClass = 'h-1.5',
  className = '',
}: {
  value: number;
  tone?: 'accent' | 'success' | 'warning' | 'error';
  heightClass?: string;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const color =
    tone === 'success'
      ? 'var(--qg-success)'
      : tone === 'warning'
        ? 'var(--qg-warning)'
        : tone === 'error'
          ? 'var(--qg-error)'
          : 'var(--qg-accent)';
  return (
    <div className={`w-full overflow-hidden rounded-full bg-[var(--qg-canvas)] ${heightClass} ${className}`}>
      <div
        className="h-full rounded-full transition-all duration-300"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
    </div>
  );
}

export function StatusText({
  tone = 'neutral',
  icon,
  children,
  className = '',
}: {
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'error';
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const toneCls =
    tone === 'success'
      ? 'text-[var(--qg-success)]'
      : tone === 'warning'
        ? 'text-[var(--qg-warning)]'
        : tone === 'error'
          ? 'text-[var(--qg-error)]'
          : tone === 'accent'
            ? 'text-[var(--qg-accent-soft)]'
            : 'text-[var(--qg-text-secondary)]';
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${toneCls} ${className}`}>
      {icon}
      <span>{children}</span>
    </span>
  );
}

export function InlineNotice({
  tone = 'info',
  title,
  children,
  action,
  className = '',
}: {
  tone?: 'info' | 'success' | 'warning' | 'error';
  title?: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const styles =
    tone === 'error'
      ? {
          wrap: 'border-[var(--qg-error)]/30 bg-[var(--qg-error)]/8 text-[var(--qg-text)]',
          Icon: AlertCircle,
          iconColor: 'text-[var(--qg-error)]',
        }
      : tone === 'warning'
        ? {
            wrap: 'border-[var(--qg-warning)]/30 bg-[var(--qg-warning)]/8 text-[var(--qg-text)]',
            Icon: AlertTriangle,
            iconColor: 'text-[var(--qg-warning)]',
          }
        : tone === 'success'
          ? {
              wrap: 'border-[var(--qg-success)]/30 bg-[var(--qg-success)]/8 text-[var(--qg-text)]',
              Icon: CheckCircle2,
              iconColor: 'text-[var(--qg-success)]',
            }
          : {
              wrap: 'border-[var(--qg-border)] bg-[var(--qg-surface)] text-[var(--qg-text-secondary)]',
              Icon: Info,
              iconColor: 'text-[var(--qg-accent-soft)]',
            };
  const IconComp = styles.Icon;
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${styles.wrap} ${className}`}>
      <div className="flex min-w-0 items-start gap-2.5">
        <IconComp className={`mt-0.5 h-4 w-4 shrink-0 ${styles.iconColor}`} />
        <div className="min-w-0 space-y-0.5">
          {title && <div className="font-semibold text-[var(--qg-text)]">{title}</div>}
          <div className="leading-relaxed opacity-90">{children}</div>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className = '',
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--qg-border-strong)] bg-[var(--qg-surface)]/70 px-6 py-14 text-center ${className}`}
    >
      <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--qg-border)] bg-[var(--qg-elevated)] text-[var(--qg-accent-soft)]">
        {icon}
      </div>
      <h2 className="text-sm font-semibold text-[var(--qg-text)]">{title}</h2>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--qg-text-secondary)]">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ModalShell({
  open,
  onClose,
  title,
  subtitle,
  icon,
  maxWidth = 'max-w-2xl',
  footer,
  children,
}: {
  open: boolean;
  onClose?: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  maxWidth?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open || !onClose) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-[3px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div
        className={`qg-slide-up flex max-h-[90vh] w-full flex-col overflow-hidden rounded-[var(--qg-radius-lg)] border border-[var(--qg-border-strong)] bg-[var(--qg-surface)] shadow-[var(--qg-shadow-elevated)] backdrop-blur-md ${maxWidth}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--qg-border)] bg-[var(--qg-rail)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {icon && (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--qg-border)] bg-[var(--qg-elevated)] text-[var(--qg-accent-soft)]">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[var(--qg-text)]">{title}</div>
              {subtitle && <div className="truncate text-[11px] text-[var(--qg-text-muted)]">{subtitle}</div>}
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="rounded-lg p-1.5 text-[var(--qg-text-muted)] transition-colors hover:bg-[var(--qg-hover)] hover:text-[var(--qg-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--qg-border)] bg-[var(--qg-rail)] px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
