/** 欢迎页仅选择本机目录和已有工作树，不执行 Git 写操作。 */
import { Folder, FolderOpen, FolderPlus, GitBranch, GitFork, Monitor } from 'lucide-react';
import { useState } from 'react';
import { message } from '../components/ui';
import { noProject, type Project } from '../model';
import { useWorkbench } from '../store';
import { Choice, Down, Filter, Picker } from './picker';
import type { Menus } from './picker';

const noneLabel = '不选项目';

/** 显示欢迎草稿的本机目标和只读 Git 信息。 */
export function Targets({ menus }: { /** 输入器的弹层状态。 */ menus: Menus }) {
  const project = useWorkbench((state) => state.project);
  const repo = useWorkbench((state) => state.repo);
  return <div className="cp-targets">
    <Picker id="hostTrigger" label="选择主机" hint="本机" kind="host" menus={menus}
      trigger={<><Monitor className="cp-icon" aria-hidden="true" /><span className="cp-label">本机</span><Down /></>}>
      {(close) => <Choice value="local" label="本机" icon={Monitor} selected onChoose={close} />}
    </Picker>
    <Picker id="projectTrigger" label="选择项目" hint={project.cwd || project.name} kind="projects" menus={menus}
      trigger={<><Folder className="cp-icon" aria-hidden="true" /><span className="cp-label">{project.cwd ? project.name : noneLabel}</span><Down /></>}>
      {(close) => <Projects project={project} close={close} />}
    </Picker>
    {project.cwd && repo && <Picker id="branchTrigger" label="选择分支与工作树" hint={repo.head} kind="branches" menus={menus}
      trigger={<><GitBranch className="cp-icon" aria-hidden="true" /><span className="cp-label">{repo.head}</span><Down /></>}>
      {(close) => <>
        <div className="cp-heading"><Folder className="cp-icon" aria-hidden="true" /><span className="cp-label">{project.name}</span></div>
        <div className="cp-list cp-refs">
          {[...new Set([repo.head, ...repo.branches])].map((branch) => <Choice key={branch} value={branch} label={branch}
            selected={branch === repo.head} icon={GitBranch} disabled={branch !== repo.head}
            subtitle={branch === repo.head ? '当前所在分支或提交' : '未在当前目录检出'} onChoose={close} />)}
        </div>
        <div className="cp-divider" />
        <Choice value="new" label="使用新工作树" icon={GitFork} subtitle="请在应用外创建工作树" disabled />
        {repo.trees.length > 0 && <>
          <div className="cp-divider" /><div className="cp-heading">已有工作树</div>
          <div className="cp-list cp-trees">{repo.trees.map((tree) => <Choice key={tree.cwd} value={tree.cwd} label={tree.name}
            icon={GitFork} selected={tree.cwd === project.cwd} subtitle={tree.cwd} onChoose={() => {
              close();
              useWorkbench.getState().choose(tree);
            }} />)}</div>
        </>}
      </>}
    </Picker>}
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
    <div className="cp-list">
      {matches.length ? matches.map((item) => <Choice key={item.cwd} value={item.cwd} label={item.name}
        icon={Folder} selected={item.cwd === project.cwd}
        subtitle={projects.some((other) => other !== item && other.name === item.name) ? item.cwd : undefined}
        onChoose={() => choose(item)} />) : <p role="status">没有匹配的项目</p>}
    </div>
    <div className="cp-foot">
      <Choice value="pick" icon={FolderPlus} label="打开文件夹…" onChoose={() => {
        close();
        void useWorkbench.getState().pickDirectory('retarget').catch(() => message.error('无法打开文件夹，请检查目录访问权限'));
      }} />
      <Choice value="none" icon={FolderOpen} label={noneLabel} selected={!project.cwd} onChoose={() => choose(noProject)} />
    </div>
  </>;
}
