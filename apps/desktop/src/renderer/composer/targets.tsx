/** 欢迎页选择本机项目和 Git 目标；新工作树留待首次发送时创建。 */
import { Folder, FolderOpen, FolderPlus, Monitor } from 'lucide-react';
import { useState } from 'react';
import { message } from '../components/ui';
import { noProject, type Project } from '../model';
import { useWorkbench } from '../store';
import { Choice, Down, Filter, Picker } from './picker';
import type { Menus } from './picker';
import { WorktreePicker } from './worktree-picker';
import {
  cpFootClass,
  cpIconClass,
  cpLabelClass,
  cpListClass,
  cpListEmptyClass,
  cpTargetsClass,
} from './composer.styles';

const noneLabel = '不选项目';

/** 显示欢迎草稿的本机项目与分支、工作树选择。 */
export function Targets({ menus }: { /** 输入器的弹层状态。 */ menus: Menus }) {
  const project = useWorkbench((state) => state.project);
  const repo = useWorkbench((state) => state.repo);
  const worktree = useWorkbench((state) => state.worktree);
  const busy = useWorkbench((state) => state.worktreeBusy);
  const plan = useWorkbench((state) => state.planWorktree);
  const choose = useWorkbench((state) => state.choose);
  const remove = useWorkbench((state) => state.removeWorktree);
  return <div className={cpTargetsClass}>
    <Picker id="hostTrigger" label="选择主机" hint="本机" kind="host" menus={menus}
      trigger={<><Monitor className={cpIconClass} aria-hidden="true" /><span className={cpLabelClass}>本机</span><Down /></>}>
      {(close) => <Choice value="local" label="本机" icon={Monitor} selected onChoose={close} />}
    </Picker>
    <Picker id="projectTrigger" label="选择项目" hint={project.cwd || project.name} kind="projects" menus={menus}
      triggerProps={{ disabled: busy }}
      trigger={<><Folder className={cpIconClass} aria-hidden="true" /><span className={cpLabelClass}>{project.cwd ? project.name : noneLabel}</span><Down /></>}>
      {(close) => <Projects project={project} close={close} />}
    </Picker>
    {project.cwd && repo && <WorktreePicker project={project} repo={repo} menus={menus}
      worktree={worktree} busy={busy} plan={plan} choose={choose} remove={remove} />}
  </div>;
}

function Projects({ project, close }: { /** 已选目标。 */ project: Project; /** 提交后收起。 */ close(): void }) {
  const projects = useWorkbench((state) => state.projects);
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = projects.filter((item) => item.cwd && `${item.name} ${item.cwd}`.toLowerCase().includes(term));
  const choose = (next: Project) => {
    close();
    useWorkbench.getState().choose(next);
  };
  return <>
    <Filter id="projectSearch" label="搜索项目" value={query} set={setQuery} />
    <div className={cpListClass}>
      {matches.length ? matches.map((item) => <Choice key={item.cwd} value={item.cwd} label={item.name}
        icon={Folder} selected={item.cwd === project.cwd}
        subtitle={projects.some((other) => other !== item && other.name === item.name) ? item.cwd : undefined}
        onChoose={() => choose(item)} />) : <p className={cpListEmptyClass} role="status">没有匹配的项目</p>}
    </div>
    <div className={cpFootClass}>
      <Choice value="pick" icon={FolderPlus} label="打开文件夹…" onChoose={() => {
        close();
        void useWorkbench.getState().pickDirectory('retarget').catch(() => message.error('无法打开文件夹，请检查目录访问权限'));
      }} />
      <Choice value="none" icon={FolderOpen} label={noneLabel} selected={!project.cwd} onChoose={() => choose(noProject)} />
    </div>
  </>;
}
