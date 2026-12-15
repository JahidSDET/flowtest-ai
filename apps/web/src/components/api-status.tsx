'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

export function ApiStatus() {
  const { data, isError, isPending } = useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const res = await api.GET('/api/v1/health');
      if (!res.data) throw new Error('unreachable');
      return res.data;
    },
    refetchInterval: 30_000,
  });
  return (
    <p className="text-sm" role="status">
      <span className="font-medium">{t('status.api')}: </span>
      {isPending ? '…' : isError ? t('status.down') : `${t('status.ok')} (v${data?.version})`}
    </p>
  );
}
