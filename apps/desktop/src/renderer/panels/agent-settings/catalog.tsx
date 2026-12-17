/** 设置目录按原生来源分组；只用展示数据渲染项目，不缓存完整提示词副本。 */
import { Box, ChevronDown, Cpu, Folder, Layers, UserRound } from 'lucide-react';
import { useId } from 'react';
import type { ReactNode } from 'react';
import type { AgentModelRole, AgentSettingsSnapshot } from '@omp-bot/protocol';
import { AgentAvatar } from '../../subagents/avatar';
import { catalogFilter, definitionAvatar, modelKey, roleLabel, sourceLabels } from './catalog-data';
import type { SettingsTab } from './catalog-data';
import * as S from './styles';

const tones = {
  smol: ['#8ce8ff', '#319dfe', '#2251c9'], slow: ['#95f3bc', '#35c384', '#108067'],
  task: ['#ffdb93', '#ff9749', '#dc552b'], advisor: ['#b4c8ff', '#687afa', '#4841cb'],
};
const blades = {
  smol: ['M16 16V1Q16 0 17 1L24 8V16Z', 4], slow: ['M16 16Q4 7 15 1Q25 1 16 16Z', 5],
  task: ['M16 16 11 5 16 1 21 6Z', 8], advisor: ['M16 16 9 4Q22 -1 23 8Z', 4],
} as const;

// 新角色复用原有色板和叶片，未收录的角色也有默认图标。
const variants = new Map<string, [keyof typeof tones, keyof typeof blades]>([
  ['default', ['advisor', 'task']], ['vision', ['task', 'slow']], ['plan', ['slow', 'smol']],
  ['commit', ['advisor', 'smol']], ['tiny', ['smol', 'slow']], ['memory', ['slow', 'task']],
  ['widget', ['task', 'smol']], ['image', ['advisor', 'slow']], ['web', ['smol', 'advisor']],
  ['speech', ['slow', 'advisor']], ['dictation', ['smol', 'task']], ['judge', ['task', 'advisor']],
]);

/** 角色风车沿用定稿的叶片和色彩；位置与角色不靠颜色区分。 */
export function RoleMark({ role, size }: {
  /** 原生模型角色。 */ role: AgentModelRole;
  /** 以像素为单位的图标宽高。 */ size: number;
}) {
  const id = useId();
  const style = Object.hasOwn(tones, role) ? role as keyof typeof tones : 'smol';
  const [tone, shape] = variants.get(role) ?? [style, style];
  const [light, mid, deep] = tones[tone];
  const [blade, count] = blades[shape];
  return <svg className="agent-role-mark" aria-hidden="true" width={size} height={size} viewBox="0 0 32 32">
    <defs><linearGradient id={id} x1="80%" y1="0" x2="15%" y2="100%">
      <stop stopColor={light} /><stop offset=".57" stopColor={mid} /><stop offset="1" stopColor={deep} />
    </linearGradient></defs>
    {Array.from({ length: count }, (_, i) => <path key={i} d={blade} transform={`rotate(${i * 360 / count} 16 16)`} fill={`url(#${id})`} />)}
  </svg>;
}

interface CatalogProps {
  /** 当前目录类别。 */ tab: SettingsTab;
  /** 宿主回读的显示数据。 */ data: AgentSettingsSnapshot;
  /** 搜索词，可跨显示列匹配。 */ query: string;
  /** 当前所选的显示标识。 */ selected?: string;
  /** 检查所选条目。 */ select(id: string): void;
  /** 清除当前筛选词。 */ clear(): void;
}

const sourceIcons = { project: Folder, user: UserRound, bundled: Box };

/** 原生折叠组和按钮兼容键盘与屏幕阅读器。 */
export function Catalog({ tab, data, query, selected, select, clear }: CatalogProps) {
  const matches = catalogFilter(query);
  const groups: ReactNode[] = [];
  const row = (id: string, label: string, symbol: ReactNode, hint?: string, source?: string) => (
    <button type="button" className={S.AGENT_CATALOG_ROW} key={id} data-settings-entry={id} data-source={source} aria-current={id === selected || undefined}
      onClick={() => select(id)}><span className={S.AGENT_CATALOG_SYMBOL}>{symbol}</span>
      <span className={S.AGENT_CATALOG_NAME} title={label}>{label}</span>{hint && <small>{hint}</small>}
    </button>
  );
  const group = (title: string, mark: ReactNode, rows: ReactNode[], key = title) => {
    if (!rows.length) return;
    groups.push(<details className={S.AGENT_CATALOG_DETAILS} key={key} open><summary className={S.AGENT_CATALOG_SUMMARY}><ChevronDown size={13} />{mark}<span>{title}</span><small>{rows.length}</small></summary>{rows}</details>);
  };

  if (tab === 'agents') {
    for (const source of ['project', 'user', 'bundled'] as const) {
      const title = sourceLabels[source];
      const Icon = sourceIcons[source];
      group(title, <Icon size={15} />, data.agents.filter(agent => agent.source === source && matches(
        source === 'project' ? '当前项目' : title, agent.name, agent.description, agent.filePath,
        agent.inherited ? '继承 上级目录' : undefined, agent.overrideModel, agent.resolved, agent.prewalk, agent.advisor, ...agent.patterns,
      )).map(agent => row(agent.name, agent.name, <AgentAvatar avatar={definitionAvatar(agent.name)} size={24} />,
        agent.disabled ? '停用' : agent.inherited ? '继承' : undefined, source)));
    }
  } else {
    group('模型角色', <Layers size={15} />, data.roles.filter(role => matches(
      '模型角色', `@${role.id}`, roleLabel(role.id), role.resolved, role.project, role.global,
    )).map(role => row(`@${role.id}`, `@${role.id}`, <RoleMark role={role.id} size={20} />, roleLabel(role.id))), 'roles');
    const providers = new Map<string, ReactNode[]>();
    for (const model of data.models) {
      const id = modelKey(model);
      if (!matches(model.id, model.name, id)) continue;
      let rows = providers.get(model.provider);
      if (!rows) providers.set(model.provider, rows = []);
      rows.push(row(id, model.id, <Box size={17} />));
    }
    for (const [provider, rows] of providers) group(provider, <Cpu size={15} />, rows, `provider:${provider}`);
  }
  if (groups.length) return groups;
  return <div className={S.AGENT_CATALOG_EMPTY}><p>{query ? '没有匹配的结果。' : '当前没有可浏览的配置。'}</p>
    {query && <button type="button" className={S.AGENT_CATALOG_EMPTY_BTN} onClick={clear}>清除搜索</button>}</div>;
}
