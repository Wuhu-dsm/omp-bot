/** 核心输入器、触发器控件与共用浮层菜单的 Tailwind v4 静态样式集合。 */
import type { PickerKind } from './picker';

/** 主对话与欢迎页输入器外层容器：透明无边框，仅由 `.cp-edge` 承载单层描边。 */
export const cpWrapMainClass =
  'cp-wrap composer-wrap text-left w-full max-w-none p-0 border-0 rounded-none bg-transparent shadow-none backdrop-blur-none [font-size:var(--cp-font)] leading-[20px] text-ink';

/** 子代理定向输入器外层容器：保留外层留白且不恢复双边框。 */
export const cpWrapAgentClass =
  'cp-wrap composer-wrap sa-composer text-left flex-none self-center w-[min(100%,840px)] max-w-none box-border pt-[6px] px-[clamp(10px,1.65vw,20px)] pb-[14px] border-0 rounded-none bg-transparent shadow-none backdrop-blur-none [font-size:var(--cp-font)] leading-[20px] text-ink';

/** 单层 1px 圆角遮罩边框与聚焦棱镜光晕。 */
export const cpEdgeClass = [
  'cp-edge relative p-px rounded-[20px] bg-transparent [box-shadow:var(--cp-shadow)] transition-[box-shadow] duration-[160ms]',
  "before:content-[''] before:absolute before:inset-0 before:rounded-[inherit] before:p-px before:[background:var(--cp-rim)]",
  'before:[mask-image:linear-gradient(#000_0_0),linear-gradient(#000_0_0)] before:[mask-clip:content-box,border-box]',
  'before:[mask-origin:content-box,border-box] before:[mask-composite:exclude] before:pointer-events-none',
  'has-[textarea:focus]:bg-transparent has-[textarea:focus]:[box-shadow:var(--cp-shadow),var(--cp-focus)]',
  'has-[textarea:focus]:before:[background:var(--prism-grad-h)]',
].join(' ');

/** 编辑面板表面：含默认双主题与 `.desktop-chat` 磨砂叠加，以及窄窗/拖放态响应。 */
export const cpEditorClass = [
  'cp-editor rounded-[19px] pt-[12px] px-[9px] pb-[9px]',
  'bg-[color-mix(in_srgb,var(--cp-field)_94%,transparent)] backdrop-blur-[18px]',
  'dark:bg-[color-mix(in_srgb,var(--surface-popover)_82%,transparent)] dark:backdrop-blur-[16px]',
  '[.desktop-chat_&]:dark:bg-[color-mix(in_srgb,var(--surface-popover)_82%,transparent)] [.desktop-chat_&]:dark:backdrop-blur-[16px]',
  '[.desktop-chat_&]:light:bg-[color-mix(in_srgb,var(--surface-popover)_90%,transparent)] [.desktop-chat_&]:light:backdrop-blur-[18px]',
  '[html[data-bg]_&]:bg-[color-mix(in_srgb,var(--surface-popover)_80%,transparent)] [html[data-bg]_&]:backdrop-blur-[18px] [html[data-bg]_&]:backdrop-saturate-[132%]',
  'has-[.input-actions]:relative',
  '[[data-input-drop-active]_&]:outline-1 [[data-input-drop-active]_&]:outline-dashed [[data-input-drop-active]_&]:outline-prism-violet [[data-input-drop-active]_&]:-outline-offset-[3px]',
  '[@container_draft_(max-width:400px)]:px-[6px]',
  '[@media(max-height:510px)]:[.m2-composer-center_&]:pt-[8px] [@media(max-height:510px)]:[.m2-composer-center_&]:pb-[6px]',
].join(' ');

/** 原生多行输入框：自适应内容高度，保留子代理与短窗高度约束。 */
export const cpTextareaClass = [
  'block resize-none outline-none text-ink w-full min-h-[29px] max-h-[min(168px,28vh)] px-[7px] py-0',
  'font-normal [font-size:var(--cp-body)] leading-[24px] font-sans caret-prism-violet bg-transparent border-0',
  '[scrollbar-width:thin] [field-sizing:content]',
  'placeholder:text-[var(--cp-muted)] placeholder:opacity-[0.92]',
  '[.sa-composer_&]:max-h-[min(145px,26vh)] [.sa-composer_&]:read-only:text-ink-secondary',
  '[@media(max-height:660px)]:[.m2-chat-layout_&]:max-h-[72px]',
  '[@media(max-height:510px)]:[.m2-chat-layout_&]:[&#chatInput]:max-h-[44px]',
  '[@media(max-height:510px)]:[.m2-chat-layout_&]:[&#chatInput]:min-h-[24px]',
  '[@media(max-height:510px)]:[.m2-chat-layout_&]:[&#chatInput]:leading-[22px]',
].join(' ');

/** 输入器底部控制栏；同时承接附件按钮 `#attachBtn` 与隐藏文件输入的布局样式。 */
export const cpBarClass = [
  'cp-bar flex items-center gap-[3px] mt-[6px]',
  '[@container_draft_(max-width:525px)]:gap-[1px]',
  '[.sa-composer_&]:gap-[8px]',
  '[@media(max-height:510px)]:[.m2-composer-center_&]:mt-[2px]',
  '[&_#attachmentInput[hidden]]:hidden',
  '[&_#attachBtn]:flex [&_#attachBtn]:items-center [&_#attachBtn]:justify-center [&_#attachBtn]:flex-none',
  '[&_#attachBtn]:h-[30px] [&_#attachBtn]:w-[30px] [&_#attachBtn]:min-w-[30px] [&_#attachBtn]:p-0 [&_#attachBtn]:rounded-full',
  '[&_#attachBtn]:text-ink-secondary [&_#attachBtn]:transition-[color,background-color] [&_#attachBtn]:duration-[140ms]',
  '[&_#attachBtn:hover]:bg-hover [&_#attachBtn:hover]:text-ink',
  '[&_#attachBtn[aria-expanded=true]]:bg-hover [&_#attachBtn[aria-expanded=true]]:text-ink',
  '[&_#attachBtn_svg]:w-[20px] [&_#attachBtn_svg]:h-[20px]',
].join(' ');

/** 底部控制栏弹性占位。 */
export const cpSpaceClass = 'cp-space flex-[1_0_4px]';

/** 32x32 圆形主发送/停止按钮。 */
export const cpSendClass = [
  'cp-send grid place-items-center flex-none border-0 p-0 leading-none rounded-full w-[32px] h-[32px] ml-[5px]',
  '[@container_draft_(max-width:400px)]:ml-[2px] [.sa-composer_&]:ms-0',
  '[background:var(--prism-cta)] text-[var(--cp-white)] transition-[background-color,filter,color] duration-[140ms]',
  'data-[action=stop]:[background:var(--surface-selected)] data-[action=stop]:text-status-error',
  'data-[action=stop]:hover:[background:color-mix(in_srgb,var(--status-error)_12%,var(--cp-field))]',
  'focus-visible:outline-2 focus-visible:outline-prism-violet focus-visible:outline-offset-[2px]',
  'disabled:opacity-[0.74] disabled:saturate-[0.76] enabled:hover:brightness-110',
].join(' ');

/** 主按钮内 20px SVG 图标。 */
export const cpSendIconClass = 'cp-icon block m-0 w-[20px] h-[20px] [stroke-width:2.1] pointer-events-none flex-none align-middle';

/** 停止动作实心方块图标修正。 */
export const cpStopIconClass = 'cp-stop fill-current stroke-none';

/** 标准 16px 工具栏/菜单图标。 */
export const cpIconClass = 'cp-icon flex-none w-[16px] h-[16px] align-middle';

/** 触发器尾部的 13px 下拉箭头，展开时旋转 180 度。 */
export const cpDownIconClass =
  'cp-icon cp-down flex-none w-[13px] h-[13px] align-middle -ml-[2px] transition-[rotate,transform] duration-[140ms] group-aria-expanded/ctrl:rotate-180';

/** 菜单行尾的 13px 跳转箭头。 */
export const cpNextIconClass = 'cp-icon cp-next flex-none w-[13px] h-[13px] align-middle text-ink-muted';

/** 菜单行尾的默认选中勾选图标。 */
export const cpTickIconClass = 'cp-icon cp-tick flex-none w-[16px] h-[16px] align-middle text-ink';

/** 单行省略文本标签。 */
export const cpLabelClass = 'cp-label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 菜单行内占满剩余宽度的省略文本标签。 */
export const cpMenuLabelClass = 'cp-label flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap';

/** 触发器内次级参数文字（思考等级 / 速度）。 */
export const cpDetailClass = 'cp-detail text-[var(--cp-muted)] text-sm';

/** 欢迎页目标选择条（主机、项目、分支/工作树）。 */
export const cpTargetsClass =
  'cp-targets flex items-center gap-[4px] h-[40px] px-[6px] mb-[6px] text-[var(--cp-muted)] [@container_draft_(max-width:525px)]:px-[2px] [@container_draft_(max-width:525px)]:gap-0 [@container_draft_(max-width:525px)]:text-sm';

const cpControlPadClass = 'px-[8px] [@container_draft_(max-width:525px)]:px-[6px] [@container_draft_(max-width:400px)]:px-[4px]';

/** 所有 Picker 触发器共用的按钮基础样式。 */
export const cpControlBaseClass = [
  'cp-control group/ctrl flex items-center rounded-sm h-[30px] min-w-[30px] gap-[7px] justify-center whitespace-nowrap',
  'transition-[color,background-color] duration-[140ms] hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink',
  '[@container_draft_(max-width:525px)]:gap-[5px] [@container_draft_(max-width:400px)]:gap-[4px]',
].join(' ');

/** 按弹层类别区分的触发器尺寸与窄容器折叠规则。 */
export const cpControlKindClasses: Record<PickerKind, string> = {
  host: `${cpControlPadClass} flex-none justify-start disabled:opacity-[0.57] disabled:cursor-default [@container_draft_(max-width:400px)]:[&_.cp-label]:hidden`,
  projects: `${cpControlPadClass} max-w-[43%] justify-start disabled:opacity-[0.57] disabled:cursor-default [@container_draft_(max-width:525px)]:max-w-[40%]`,
  branches: `${cpControlPadClass} shrink-[1.5] min-w-0 justify-start disabled:opacity-[0.57] disabled:cursor-default [@container_draft_(max-width:400px)]:[&_.cp-detail]:hidden`,
  models: `${cpControlPadClass} flex-[0_1_auto] min-w-0 [@container_draft_(max-width:400px)]:text-sm`,
  permissions: `${cpControlPadClass} flex-none text-ink-secondary [@container_draft_(max-width:525px)]:[&_.cp-label]:hidden [@container_draft_(max-width:525px)]:[&_.cp-down]:hidden`,
  plan: `${cpControlPadClass} flex-none`,
  context: 'flex-none w-[30px] p-0 rounded-full text-ink-secondary',
};

/** 所有输入器浮层共用的面板容器样式。 */
export const cpMenuBaseClass = [
  'cp-menu relative z-[70] flex flex-col max-h-[var(--radix-popover-content-available-height)]',
  'bg-popover text-ink border border-border-popover rounded-xl shadow-ui-popover',
  'font-normal [font-size:var(--cp-font)] leading-[20px] font-sans outline-none',
].join(' ');

/** 按弹层类别区分的面板宽度与内边距。 */
export const cpMenuKindClasses: Record<PickerKind, string> = {
  host: 'cp-menu-host w-[min(200px,100vw_-_20px)] p-[6px]',
  projects: 'cp-menu-projects w-[min(284px,100vw_-_20px)] pt-0 px-[6px] pb-[6px]',
  branches: 'cp-menu-branches w-[min(318px,100vw_-_20px)] p-[6px] [@media(max-height:520px)]:overflow-y-auto',
  models: 'cp-menu-models w-[min(328px,100vw_-_20px)] p-[7px] overflow-y-auto overscroll-contain',
  permissions: 'cp-menu-permissions w-[min(240px,100vw_-_20px)] p-[6px]',
  plan: 'cp-menu-plan w-[min(284px,100vw_-_20px)] p-[6px]',
  context: 'cp-menu-context p-[6px]',
};

/** 浮层内标准菜单项按钮样式。 */
export const cpMenuButtonClass = [
  'flex items-center gap-[9px] py-[6px] px-[10px] min-h-[34px] w-full text-left text-ink-secondary rounded-sm',
  'transition-[color,background-color] duration-[100ms]',
  'aria-pressed:text-ink hover:text-ink aria-expanded:text-ink',
  'hover:bg-hover aria-expanded:bg-hover focus-visible:bg-hover',
  'focus-visible:outline-1 focus-visible:outline-border-control focus-visible:-outline-offset-1',
  'disabled:opacity-[0.57] disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-ink-secondary',
].join(' ');

/** 通用选项行按钮（在权限菜单中上下留白 7px）。 */
export const cpChoiceButtonClass = `${cpMenuButtonClass} [.cp-menu-permissions_&]:py-[7px]`;

/** 浮层内选项次级说明文字。 */
export const cpChoiceSubtitleClass = 'block text-sm text-[var(--cp-muted)]';

/** 浮层顶部搜索过滤栏（43px；模型菜单内为 39px）。 */
export const cpFilterClass = [
  'cp-filter flex items-center gap-[9px] py-[6px] px-[10px] min-h-[34px] w-full text-left text-ink-secondary',
  'flex-none h-[43px] mb-[5px] border-b border-hairline [.cp-menu-models_&]:h-[39px]',
].join(' ');

/** 搜索过滤栏内的 18px 搜索图标。 */
export const cpFilterIconClass = 'cp-icon flex-none w-[18px] h-[18px] align-middle';

/** 搜索过滤栏内的原生输入框。 */
export const cpFilterInputClass =
  'flex-1 min-w-0 p-0 border-0 outline-none bg-transparent text-ink caret-prism-violet placeholder:text-[var(--cp-muted)]';

/** 浮层内分组标题行。 */
export const cpHeadingClass =
  'cp-heading flex items-center gap-[9px] py-[6px] px-[10px] min-h-[30px] w-full text-left flex-none text-sm text-[var(--cp-muted)] font-medium';

/** 浮层内可滚动选项列表。 */
export const cpListClass = 'cp-list min-h-0 overflow-y-auto max-h-[404px] overscroll-contain [scrollbar-width:thin]';

/** 列表无匹配结果时的居中空态提示。 */
export const cpListEmptyClass = 'text-center py-[10px] text-[var(--cp-muted)]';

/** 浮层内水平分隔线。 */
export const cpDividerClass = 'cp-divider my-[5px] border-t border-hairline';

/** 浮层底部固定操作区。 */
export const cpFootClass = 'cp-foot mt-[5px] pt-[5px] border-t border-hairline';

/** 计划模式触发器左侧的细分隔线。 */
export const cpPlanSepClass = 'cp-plan-sep w-px h-[14px] bg-border-control mx-[2px] flex-none';

/** 计划待审阅状态的 6px 紫色圆点。 */
export const cpPlanDotClass = 'cp-plan-dot w-[6px] h-[6px] rounded-full bg-prism-violet flex-none';

/** 模型触发器内标识临时 `@plan` 模型的紧凑胶囊标签。 */
export const cpModelPlanTagClass =
  'cp-model-plan-tag flex-none py-px px-[6px] rounded-full text-[10.5px] font-semibold bg-[color-mix(in_srgb,var(--status-active)_15%,transparent)] text-status-active';

/** 计划模式浮层顶部摘要头部。 */
export const cpPlanPopHeadClass = 'cp-plan-pop-head pt-[6px] px-[10px] pb-[7px] mb-[3px] border-b border-hairline';

/** 计划模式浮层标题文字。 */
export const cpPlanPopTitleClass = 'block text-[12.5px] font-semibold text-ink';

/** 计划模式浮层路径或模型说明文字。 */
export const cpPlanPopSubClass = 'block mt-[2px] text-2xs text-ink-secondary';

/** 输入区上方本地命令与工作树处理提示条。 */
export const cpLocalHintClass = [
  'cp-local-hint [--local-tone:color-mix(in_srgb,#17b6ae_71%,var(--ink-primary))]',
  'data-[local-hint=private]:[--local-tone:color-mix(in_srgb,#a38afe_70%,var(--ink-primary))]',
  'flex items-center min-w-0 gap-[7px] text-sm text-ink-secondary py-[4px] px-[8px] rounded-[7px] mx-px mb-[7px]',
  '[background:linear-gradient(96deg,color-mix(in_srgb,var(--local-tone)_10%,transparent),transparent)]',
  '[&_svg]:text-[var(--local-tone)]',
].join(' ');

/** 本地提示条内强调标题文字。 */
export const cpLocalHintStrongClass = 'font-[550] text-[var(--local-tone)]';
