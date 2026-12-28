import type { ReactNode } from 'react';
import { CloseIcon } from './icons';

type Variant = 'error' | 'success' | 'info' | 'warning';

interface AlertProps {
  variant?: Variant;
  title?: string;
  children: ReactNode;
  onClose?: () => void;
}

export function Alert({ variant = 'error', title, children, onClose }: AlertProps) {
  return (
    <div className={`alert alert--${variant}`} role={variant === 'error' ? 'alert' : 'status'}>
      <div className="alert-content">
        {title && <strong className="alert-title">{title}</strong>}
        <div>{children}</div>
      </div>
      {onClose && (
        <button type="button" className="alert-close" onClick={onClose} aria-label="Dismiss message">
          <CloseIcon size={15} />
        </button>
      )}
    </div>
  );
}
