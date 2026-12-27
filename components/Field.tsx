import type { ReactNode } from 'react';
import type { FieldUi } from '@/src/wizard';
import type { Issue } from '@/src/validate';

// One labelled form field with its hint and its findings. The label is a real <label>, the hint and the findings are tied to the control with aria-describedby, and an
// error marks the control invalid. A warning does not: it is advice the registration guide gives, and Sent accepts the request without it.

export interface FieldProps {
  ui: Pick<FieldUi, 'key' | 'label' | 'hint' | 'control' | 'autocomplete' | 'placeholder'>;
  idPrefix: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  issues: readonly Issue[];
  showErrors: boolean;
  options?: readonly string[];
  required?: boolean;
  disabled?: boolean;
  rows?: number;
  extra?: ReactNode;
}

export function Field({ ui, idPrefix, value, onChange, onBlur, issues, showErrors, options, required, disabled, rows, extra }: FieldProps) {
  const id = `${idPrefix}-${ui.key}`;
  const errors = showErrors ? issues.filter((issue) => issue.severity === 'error') : [];
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  const describedBy = [ui.hint ? `${id}-hint` : '', errors.length > 0 ? `${id}-errors` : '', warnings.length > 0 ? `${id}-warnings` : ''].filter(Boolean).join(' ') || undefined;
  const common = {
    id,
    name: ui.key,
    value,
    disabled,
    required,
    'aria-invalid': errors.length > 0 ? true : undefined,
    'aria-describedby': describedBy,
    onBlur,
  };
  return (
    <div className="field" data-field={ui.key}>
      <label htmlFor={id}>
        {ui.label}
        {required ? <span className="req"> required</span> : null}
      </label>
      {ui.hint && (
        <p className="hint" id={`${id}-hint`}>
          {ui.hint}
        </p>
      )}
      {ui.control === 'textarea' ? (
        <textarea {...common} rows={rows ?? 3} onChange={(event) => onChange(event.target.value)} />
      ) : ui.control === 'select' ? (
        <select {...common} onChange={(event) => onChange(event.target.value)}>
          <option value="">Choose one</option>
          {(options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input {...common} type={ui.control} autoComplete={ui.autocomplete ?? 'off'} placeholder={ui.placeholder} onChange={(event) => onChange(event.target.value)} />
      )}
      {extra}
      {errors.length > 0 && (
        <ul className="findings error" id={`${id}-errors`}>
          {errors.map((issue) => (
            <li key={`${issue.code}-${issue.message}`}>
              <strong>{issue.message}</strong> {issue.fix}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="findings warning" id={`${id}-warnings`}>
          {warnings.map((issue) => (
            <li key={`${issue.code}-${issue.message}`}>
              {issue.message} {issue.fix}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
