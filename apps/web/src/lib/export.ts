import { t } from '@/lib/i18n';

/** Downloads a zip the API builds on request. Returns an error message, or nothing when the download started. */
export async function downloadZip(
  url: string,
  body: { environmentId?: string },
): Promise<string | undefined> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      return data?.error?.message ?? t('common.tryAgain');
    }
    const name =
      /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
      'flowtest-export.zip';
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    return undefined;
  } catch {
    return t('common.tryAgain');
  }
}
