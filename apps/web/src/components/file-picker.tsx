'use client';
import { Upload } from 'lucide-react';
import { useId } from 'react';
import { t } from '@/lib/i18n';

/**
 * A file field that looks like the other fields. The real input lies invisibly on top, so clicking,
 * the keyboard, screen readers and dropping a file on it all keep working.
 */
export function FilePicker({
  label,
  accept,
  file,
  onPick,
  many,
}: {
  label: string;
  accept: string;
  file?: File;
  onPick?: (file?: File) => void;
  /** Choose several files at once, or a whole folder. `chosen` says what was chosen. */
  many?: { folder?: boolean; chosen?: string; onPick: (files: File[]) => void };
}) {
  const id = useId();
  const name = many ? many.chosen : file?.name;
  const none = many ? t(many.folder ? 'file.noFolder' : 'file.noneMany') : t('file.none');
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="relative flex h-10 items-center gap-3 overflow-hidden rounded-control border border-border bg-surface pr-3 text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary hover:bg-soft">
        <span
          aria-hidden
          className="inline-flex h-full shrink-0 items-center gap-1.5 border-r border-border bg-soft px-3 font-medium"
        >
          <Upload className="size-4" />
          {many ? t(many.folder ? 'file.chooseFolder' : 'file.chooseMany') : t('file.choose')}
        </span>
        <span id={`${id}-name`} className={`truncate ${name ? '' : 'text-muted'}`}>
          {name ?? none}
        </span>
        <input
          id={id}
          type="file"
          accept={accept}
          aria-describedby={`${id}-name`}
          title={name ?? none}
          multiple={!!many}
          {...(many?.folder && { webkitdirectory: '' })}
          onChange={(e) => {
            // Closing the file window without choosing keeps the file that was there.
            const next = [...(e.target.files ?? [])];
            if (next[0]) {
              if (many) many.onPick(next);
              else onPick?.(next[0]);
            }
            // Choosing the same file again, after fixing it, must count as a new choice.
            e.target.value = '';
          }}
          className="absolute inset-0 w-full cursor-pointer opacity-0"
        />
      </div>
    </div>
  );
}
