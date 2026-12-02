import { ChevronLeft, ChevronRight } from 'lucide-react';

import { Button } from '#components/ui/button';
import { NativeSelect, NativeSelectOption } from '#components/ui/native-select';

export function DataTablePagination({
  currentPage,
  pageCount,
  setCurrentPage,
  pageSize,
  setPageSize,
  total,
}: {
  currentPage: number;
  pageCount: number;
  setCurrentPage: (page: number) => void;
  pageSize: number;
  setPageSize: (size: number) => void;
  total: number;
}) {
  return (
    <div className='flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted-foreground'>
      <span>共 {total} 项</span>
      <div className='flex items-center gap-2'>
        <NativeSelect
          aria-label='每页条数'
          value={String(pageSize)}
          onChange={(e) => setPageSize(Number(e.target.value))}
          className='h-8 w-24 text-xs'
        >
          {[12, 24, 48, 96].map((n) => (
            <NativeSelectOption key={n} value={String(n)}>
              {n} / 页
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <div className='flex items-center gap-1'>
          <Button
            size='icon-xs'
            variant='outline'
            disabled={currentPage <= 1}
            aria-label='上一页'
            onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
          >
            <ChevronLeft className='size-3.5' />
          </Button>
          <span className='px-2 tabular-nums'>
            {currentPage} / {Math.max(1, pageCount)}
          </span>
          <Button
            size='icon-xs'
            variant='outline'
            disabled={currentPage >= pageCount}
            aria-label='下一页'
            onClick={() =>
              setCurrentPage(Math.min(Math.max(1, pageCount), currentPage + 1))
            }
          >
            <ChevronRight className='size-3.5' />
          </Button>
        </div>
      </div>
    </div>
  );
}
