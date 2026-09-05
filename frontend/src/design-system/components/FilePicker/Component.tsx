import { useId, useRef, useState } from 'react';
import { Button } from '../../primitives';
import type { FilePickerProps } from './types';
import './FilePicker.css';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

function fileSummary(files: readonly File[]) {
  if (files.length === 0) return '尚未选择文件';
  if (files.length === 1) return files[0].name;
  return `已选择 ${files.length} 个文件：${files.map((file) => file.name).join('、')}`;
}

/**
 * A labelled native file input with a consistent trigger and visible selection summary.
 * Validation of file type, size and duplicates deliberately remains in the owning workflow.
 */
export function FilePicker({
  accept,
  className,
  description,
  disabled = false,
  disabledReason,
  files,
  id,
  label = '选择文件',
  multiple = false,
  name,
  onFilesChange,
  onReset,
  required = false,
  resetLabel = '移除文件'
}: FilePickerProps) {
  const generatedId = useId();
  const inputId = id ?? `file-picker-${generatedId}`;
  const descriptionId = `${inputId}-description`;
  const summaryId = `${inputId}-summary`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [internalFiles, setInternalFiles] = useState<File[]>([]);
  const selectedFiles = files ?? internalFiles;

  function handleFiles(nextFiles: File[]) {
    if (files === undefined) setInternalFiles(nextFiles);
    onFilesChange?.(nextFiles);
  }

  function reset() {
    if (inputRef.current) inputRef.current.value = '';
    handleFiles([]);
    onReset?.();
  }

  return (
    <div className={classNames('ds-file-picker', className)}>
      <input
        accept={accept}
        aria-label={typeof label === 'string' ? label : '选择文件'}
        aria-describedby={description || selectedFiles.length > 0 ? `${description ? descriptionId : ''} ${selectedFiles.length > 0 ? summaryId : ''}`.trim() : undefined}
        className="ds-file-picker__input"
        disabled={disabled}
        id={inputId}
        multiple={multiple}
        name={name}
        onChange={(event) => handleFiles(Array.from(event.currentTarget.files ?? []))}
        ref={inputRef}
        required={required}
        tabIndex={-1}
        type="file"
      />
      <div className="ds-file-picker__actions">
        <Button disabled={disabled} disabledReason={disabledReason} onClick={() => inputRef.current?.click()}>
          {label}
        </Button>
        {selectedFiles.length > 0 ? <Button disabled={disabled} disabledReason={disabledReason} onClick={reset} variant="ghost">{resetLabel}</Button> : null}
      </div>
      {description ? <div className="ds-file-picker__description" id={descriptionId}>{description}</div> : null}
      <div aria-live="polite" className="ds-file-picker__summary" id={summaryId}>{fileSummary(selectedFiles)}</div>
    </div>
  );
}
