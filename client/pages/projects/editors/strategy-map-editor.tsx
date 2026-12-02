import { Network, Table2 } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  type Issue,
  type MapLink,
  type MapObjective,
  PERSPECTIVES,
  type StrategyContent,
  type StrategyMap,
  newRowId,
  seedStrategyMap,
} from '@dingze/shared';

import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '#components/ui/native-select';
import { FilterGroup, FilterItem } from '#components/dingze/filter-group';
import {
  errorAnchors,
  moveById,
  patchById,
  removeById,
} from '#lib/dingze/rows';
import { cn } from '#lib/utils';

import {
  AddButton,
  EditorToolbar,
  ImportButton,
  RowActions,
  TextCell,
} from './kit';
import { MapDiagram } from './map-diagram';

type Props = {
  value: StrategyMap;
  onChange: (next: StrategyMap) => void;
  readOnly: boolean;
  issues: Issue[];
  upstream: { 'S1-01'?: StrategyContent };
};

const KIND_LABELS = {
  cause: '纵向因果（支撑上层）',
  synergy: '横向协同（同层）',
} as const;

/** S1-02: the table is the source of truth; the diagram is a view of the same data. */
export function StrategyMapEditor({
  value,
  onChange,
  readOnly,
  issues,
  upstream,
}: Props) {
  const [view, setView] = useState<'table' | 'diagram'>('table');
  const invalid = errorAnchors(issues);
  const objectives = useMemo(() => value.objectives ?? [], [value.objectives]);
  const links = value.links ?? [];
  const seed = upstream['S1-01'] ? seedStrategyMap(upstream['S1-01']) : null;

  // Row callbacks read the latest value through a ref: they stay the same function between renders (so the
  // relation rows can be memoized — a long list of selects made every delete slow) and two quick clicks never
  // work from a stale list.
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  }, [value, onChange]);
  const setObjectives = (next: MapObjective[]) =>
    onChange({ ...value, objectives: next });
  const setLinks = (next: MapLink[]) => onChange({ ...value, links: next });
  const patchLink = useCallback((id: string, patch: Partial<MapLink>) => {
    const { value: v, onChange: change } = latest.current;
    change({ ...v, links: patchById(v.links ?? [], id, patch) });
  }, []);
  const removeLink = useCallback((id: string) => {
    const { value: v, onChange: change } = latest.current;
    change({ ...v, links: removeById(v.links ?? [], id) });
  }, []);
  const moveLink = useCallback((id: string, delta: -1 | 1) => {
    const { value: v, onChange: change } = latest.current;
    change({ ...v, links: moveById(v.links ?? [], id, delta) });
  }, []);
  const groups = useMemo(
    () =>
      PERSPECTIVES.map((p) => ({
        key: p.key,
        label: p.label,
        items: objectives.filter((o) => o.perspective === p.key),
      })),
    [objectives],
  );
  const removeObjective = (id: string) =>
    onChange({
      objectives: removeById(objectives, id),
      links: links.filter((l) => l.from !== id && l.to !== id),
    });

  return (
    <section aria-label='战略地图' className='flex flex-col gap-4'>
      <EditorToolbar hint='按四个层面列出战略目标，再用关系说明下层如何支撑上层、同层如何协同。'>
        {objectives.length === 0 && seed ? (
          <ImportButton
            label='从战略屋带入目标'
            count={seed.objectives.length}
            readOnly={readOnly}
            onClick={() => onChange(seed)}
          />
        ) : null}
        <FilterGroup
          value={view}
          onChange={setView}
          size='sm'
          aria-label='展示方式'
        >
          <FilterItem value='table'>
            <Table2 /> 表格
          </FilterItem>
          <FilterItem value='diagram'>
            <Network /> 地图
          </FilterItem>
        </FilterGroup>
      </EditorToolbar>

      {view === 'diagram' ? (
        <MapDiagram map={value} shape='ellipse' />
      ) : (
        <>
          <div className='overflow-hidden rounded-xl border bg-card'>
            {PERSPECTIVES.map((p) => {
              const items = objectives.filter((o) => o.perspective === p.key);
              return (
                <div
                  key={p.key}
                  className='grid border-b last:border-b-0 md:grid-cols-[140px_1fr]'
                >
                  <div className='bg-muted px-3 py-3'>
                    <div className='text-sm font-bold text-brand'>
                      {p.label}
                    </div>
                  </div>
                  <div className='flex flex-col gap-2 p-3'>
                    {items.map((o) => (
                      <div key={o.id} className='flex items-start gap-2'>
                        <div className='grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_1fr]'>
                          <TextCell
                            label={`${p.label}目标`}
                            placeholder='战略目标'
                            value={o.title}
                            onChange={(title) =>
                              setObjectives(
                                patchById(objectives, o.id, { title }),
                              )
                            }
                            readOnly={readOnly}
                            anchor={o.id}
                            invalid={invalid.has(o.id)}
                          />
                          <TextCell
                            label={`${p.label}目标说明`}
                            placeholder='说明'
                            value={o.note}
                            onChange={(note) =>
                              setObjectives(
                                patchById(objectives, o.id, { note }),
                              )
                            }
                            readOnly={readOnly}
                          />
                        </div>
                        <RowActions
                          label={o.title || `${p.label}目标`}
                          readOnly={readOnly}
                          onRemove={() => removeObjective(o.id)}
                        />
                      </div>
                    ))}
                    {!readOnly ? (
                      <div>
                        <AddButton
                          label={`添加${p.label}目标`}
                          onClick={() =>
                            setObjectives([
                              ...objectives,
                              {
                                id: newRowId('o'),
                                perspective: p.key,
                                title: '',
                                note: '',
                              },
                            ])
                          }
                        />
                      </div>
                    ) : items.length === 0 ? (
                      <span className='text-xs text-muted-foreground'>—</span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className='flex flex-col gap-2'>
            <EditorToolbar
              inline
              hint='纵向因果自下而上，横向协同只连同一层面。'
            >
              {!readOnly ? (
                <AddButton
                  label='添加关系'
                  disabled={objectives.length < 2}
                  onClick={() =>
                    setLinks([
                      ...links,
                      { id: newRowId('r'), from: '', to: '', kind: 'cause' },
                    ])
                  }
                />
              ) : null}
            </EditorToolbar>
            {links.length === 0 ? (
              <p className='rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground'>
                还没有关系
              </p>
            ) : (
              <ul className='overflow-hidden rounded-xl border bg-card'>
                {links.map((link) => (
                  <LinkRow
                    key={link.id}
                    link={link}
                    groups={groups}
                    invalid={invalid.has(link.id)}
                    readOnly={readOnly}
                    onPatch={patchLink}
                    onRemove={removeLink}
                    onMove={moveLink}
                  />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

type Group = { key: string; label: string; items: MapObjective[] };

const LinkRow = memo(function LinkRow({
  link,
  groups,
  invalid,
  readOnly,
  onPatch,
  onRemove,
  onMove,
}: {
  link: MapLink;
  groups: Group[];
  invalid: boolean;
  readOnly: boolean;
  onPatch: (id: string, patch: Partial<MapLink>) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
}) {
  return (
    <li
      data-anchor={link.id}
      className={cn(
        'grid items-center gap-2 border-b px-3 py-2 last:border-b-0 md:grid-cols-[1fr_auto_1fr_auto]',
        invalid && 'bg-destructive/5',
      )}
    >
      <ObjectiveSelect
        label='起点目标'
        groups={groups}
        value={link.from}
        disabled={readOnly}
        onChange={(from) => onPatch(link.id, { from })}
      />
      <NativeSelect
        aria-label='关系类型'
        value={link.kind}
        disabled={readOnly}
        onChange={(e) =>
          onPatch(link.id, { kind: e.target.value as MapLink['kind'] })
        }
      >
        {Object.entries(KIND_LABELS).map(([k, label]) => (
          <NativeSelectOption key={k} value={k}>
            {label} →
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <ObjectiveSelect
        label='终点目标'
        groups={groups}
        value={link.to}
        disabled={readOnly}
        onChange={(to) => onPatch(link.id, { to })}
      />
      <RowActions
        label='这条关系'
        readOnly={readOnly}
        onRemove={() => onRemove(link.id)}
        onMove={(delta) => onMove(link.id, delta)}
      />
    </li>
  );
});

function ObjectiveSelect({
  label,
  groups,
  value,
  onChange,
  disabled,
}: {
  label: string;
  groups: Group[];
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  return (
    <NativeSelect
      aria-label={label}
      className='w-full'
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <NativeSelectOption value=''>选择目标…</NativeSelectOption>
      {groups.map((g) => (
        <NativeSelectOptGroup key={g.key} label={g.label}>
          {g.items.map((o) => (
            <NativeSelectOption key={o.id} value={o.id}>
              {o.title || '（未命名）'}
            </NativeSelectOption>
          ))}
        </NativeSelectOptGroup>
      ))}
    </NativeSelect>
  );
}
