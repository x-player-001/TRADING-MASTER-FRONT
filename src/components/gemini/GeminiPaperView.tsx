import type { ReactNode } from 'react';
import { Alert, Button, Empty, Spin } from 'antd';
import type { UseQueryResult } from '@tanstack/react-query';
import styles from '../../pages/GeminiPaper.module.scss';

export function QueryView<T>({ query, children }: {
  query: UseQueryResult<T>; children: (data: T) => ReactNode;
}) {
  return <>
    {query.error && <Alert showIcon type="error" message={query.error.message}
      action={<Button size="small" onClick={() => query.refetch()}>重试</Button>} />}
    {query.data !== undefined ? children(query.data) : query.isPending && <div className={styles.loading}><Spin /></div>}
  </>;
}

export function NoData({ children }: { children: ReactNode }) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={children} />;
}

export function ReviewLink({ id, children }: { id: string; children?: ReactNode }) {
  return <a href={'#gemini-paper?review=' + encodeURIComponent(id)}>{children ?? id}</a>;
}
