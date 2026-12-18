# 对页：Apple 材质与交互研究（废案）

> **废案说明**：对应原型 `prototypes/glass-workbench-prototype/` 按废案保留，不作正式 UI 规范，也不再作为待评审或可迁入正式端的入口。下文是当时研究笔记。

**取舍：玻璃标出可以操作的地方，纸面负责阅读。** 资料页应让人知道它从哪一句打开，关掉后还能接着读、接着写。不靠壁纸、背景联动或跨屏连线解释关系。本笔记只服务于独立离线原型评审，不是正式 UI 规范。

**核对范围**：以 Apple HIG 正文与配图说明、Apple Newsroom 新闻稿、WWDC 官方章节与带时间码的逐字稿，以及 WebKit 对 Apple 官网案例的原始记录为证。下文「官方示例」描述这些资料所载的现象；「桌面取舍」与试用预期是本项目的设计判断。未在 Apple 设备上复现或测量，未运行原型，也没有移植 SwiftUI、UIKit、AppKit 或系统光学算法。原型仅用 Chromium/Electron 可用的 Web 表现手段近似材质层次。

## 1. 玻璃只用于导航与操作

| 一手资料与定位 | 官方示例或指引 | 桌面取舍与试用 |
| --- | --- | --- |
| [HIG · Materials / Liquid Glass](https://developer.apple.com/design/human-interface-guidelines/materials#Liquid-Glass)，找 Regular、Clear 的并列说明和配图 | Regular 在明、暗底图上分别呈现不同明度，通过局部模糊与明度调整保护前景可读性，适合侧栏、提示和弹出层等文字较多的表面。Clear 图例中底图细节更明显；它用于图片或视频等背景，亮底还可能需要压暗。HIG 把 Liquid Glass 放在功能层，而不是内容层。 | 取 Regular 的可读性优先，不用 Clear 作文字底。左栏、菜单和输入器外壳各自一层玻璃，输入正文、聊天正文、终端、代码和表格用不透明表面。见步骤 1。 |
| [WWDC25 · Meet Liquid Glass / Dynamics，1:29](https://developer.apple.com/videos/play/wwdc2025/219/?time=89)，后半段找 “When showing a menu” | 官方讲解演示材质在触摸时立即亮起、变形；菜单从原按钮所在处展开，说明菜单和按钮的对应关系。Apple 还示例了实时弯折光线和透镜效果。 | 保留按下局部起光和菜单的空间起点；鼠标只需克制反馈，不复刻触摸形变、实时折射或光扩散。见步骤 4。 |
| [WWDC25 · Meet Liquid Glass / Adaptivity，6:00](https://developer.apple.com/videos/play/wwdc2025/219/?time=360)，找 “scroll edge effects” | 正文滚过浮动控件下方时，渐隐或压暗提供分隔，让标题仍可读；工具条下若另有固定列头，示例还有均匀分隔的 hard style。 | 只在文字经过工具条下方时打开短边缘遮光；不让纸面随滚动整体变色，不逐帧调模糊，也不为固定列头示例另添背景效果。见步骤 1。 |
| [WWDC25 · Meet Liquid Glass / Principles，10:31](https://developer.apple.com/videos/play/wwdc2025/219/?time=631)，找 “loses focus”“glass on glass”“Regular and Clear” | Mac 或 iPad 窗口失焦时，材质退居次要；示例以表格说明内容玻璃会争夺层级，明确避免玻璃叠玻璃，内层可用填充；末段示例区分减少透明度、增强对比和减少动态的作用。 | 失焦收敛高光而不削弱文字；菜单和壳上控件不叠加第二层模糊。减少透明、增强对比或不支持模糊时改实色并保留边界，强制颜色用系统色；这不是 Apple 的系统降级预设。见步骤 1、6。 |

## 2. 窗口变窄不应丢掉选择

| 一手资料与定位 | 官方示例或指引 | 桌面取舍与试用 |
| --- | --- | --- |
| [Apple Newsroom · Apple introduces a delightful and elegant new software design](https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/)，2025-06-09，“Updated App Designs” 中 “Tab bars and sidebars” 段 | iOS 26 标签栏随向下滚动缩小、向上滚动展开，缩小后导航仍可访问。该段也说到 iPadOS、macOS 上 **Apple TV 应用**的侧栏折射后方内容、反映周边内容与墙纸。这里指的是应用，不是 tvOS 侧栏。 | 借鉴「让出内容空间时仍找得到导航」与「辨认控制层」；不照搬滚动触发缩栏，也不用影视画面、墙纸或折射。资料页不因正文滚动被收走。见步骤 1、2。 |
| [WWDC25 · Elevate the design of your iPad app / Navigation，1:25](https://developer.apple.com/videos/play/wwdc2025/208/?time=85)，[Music 示例 2:17](https://developer.apple.com/videos/play/wwdc2025/208/?time=137)，继续看到竖屏和浮动窗口 | Music 用按钮在侧栏和更紧凑的标签栏间切换；演讲随后让导航适应旋转和窗口缩小，强调缩放不能永久改变布局，有空间时应尽量恢复原状。 | 同一套会话导航在满栏、窄轨和临时浮出之间换形；切换的是呈现，不是当前会话或布局偏好。窄轨仍可到会话、新建、搜索、设置和待确认入口。见步骤 2、3。 |
| [HIG · Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars)，Discussion、Best practices、Platform considerations / macOS | 侧栏适合顶层集合，空间不够可换更紧凑的导航；建议能主动显隐、一般不超过两级。macOS 的 Mail 查看窗口缩小时可自动收起侧栏。HIG 的背景延展配图针对富媒体，不是要求所有界面都在栏后放素材。 | 左侧只露项目 → 会话及必要分组；顶栏按钮和 `Ctrl/Cmd+B` 都能回到导航。自动收轨不改手动显隐或宽度偏好，不把正文镜像到侧栏后面。见步骤 2。 |
| [HIG · Split views](https://developer.apple.com/design/human-interface-guidelines/split-views)，Discussion、Best practices、Platform considerations / iPadOS、macOS | Keynote 用分栏把幻灯片导航、演讲者备注和检查器放在主画布周围；编辑时可收起导航和备注。HIG 要求持久高亮通往详情的选项，并考虑窄窗、可拖动分隔、合理上下限和恢复入口。 | 给正文留足宽度，左右分隔线可调；空间不足先收左为轨，再把右页变浮盖。把「持续显示选择」转为会话、当前引用与标签的同形刻线，并辅以字重、填充和语义。刻线及焦点回源是本项目设计，不是 Keynote 的效果。见步骤 2、3。 |
| [HIG · Panels](https://developer.apple.com/design/human-interface-guidelines/panels)，Best practices 中 “Consider using a panel to present inspector functionality” | Inspector 跟随当前选择更新；固定内容的 Info 窗口不同。HIG 明说也可以把检查器放在分栏内，并不是必须开独立浮窗或使用 HUD。 | 右页跟随显式选择，宽时并排且可继续写，窄时才浮盖。普通切标签恢复该页、该模式的双轴位置；再次主动点引用才重新定位。收页回到可见来源，来源不在时回开关，不强拉正文。见步骤 3。 |

## 3. 按下即反馈，动画随时可中断

| 一手资料与定位 | 官方示例或指引 | 桌面取舍与试用 |
| --- | --- | --- |
| [HIG · Motion](https://developer.apple.com/design/human-interface-guidelines/motion)，Discussion、Best practices、Providing feedback | Liquid Glass 对直接触摸的反应可比触控板更明显。自定义动效应有目的、简短、可选、可取消，不要让人等动画完成，也不要只靠动效传达状态。 | 悬停只变填充；按下只反馈，动作由有效释放或键盘激活触发。文字、图标和选中语义不等动画。见步骤 4、6。 |
| [WWDC18 · Designing Fluid Interfaces，50:24](https://developer.apple.com/videos/play/wwdc2018/803/?time=3024)，Calculator 的 tap 示例，继续到 [50:59](https://developer.apple.com/videos/play/wwdc2018/803/?time=3059) | 按下即高亮，抬起才确认。手指拖出有效区再放开可取消，拖回则重新高亮。Apple 另外建议触摸区留少量容差。 | 鼠标对照的是反馈与执行分离：按下有局部反馈，移出后在外部释放不执行；不套用触摸容差，更不让动画触发发送或审批。见步骤 4。 |
| [WWDC18 · Designing Fluid Interfaces，37:10](https://developer.apple.com/videos/play/wwdc2018/803/?time=2230)，Music 的 Now Playing 示例 | 从底部迷你栏点开 Now Playing：没有沿展开方向的手势动量，演讲使用 100% 阻尼、不越界；滑动关闭：有动量，示例使用 80% 阻尼，轻微越界回弹。两组数字是 Apple 演讲中的示例，不是本项目测量。 | 普通点击开合以平顺为主，不让正文跟着弹。分隔线按指针 1:1 拖动、释放无惯性；中途反向的面板只是承接当前动画速度，不把这当成拖栏的甩动效果。见步骤 2、5。 |
| [WWDC23 · Animate with springs / Why springs，1:36](https://developer.apple.com/videos/play/wwdc2023/10158/?time=96)、[How springs work，8:33](https://developer.apple.com/videos/play/wwdc2023/10158/?time=513)、[How to use springs，17:29](https://developer.apple.com/videos/play/wwdc2023/10158/?time=1049) | 拖动滑钮松手时，固定缓动曲线接不上手势速度，而弹簧可接续初速度；后面慢速滑钮示例展示运动中换目标用当前速度继续。讲者区分感知时长与收敛时间，强调弹簧不一定要弹跳。 | 按需用阻尼弹簧接续外壳与小标记的位置和速度，终态布局立即生效，外壳位移、裁切只负责视觉过渡，不缩放文字、不复制编辑节点。业务、输入和焦点不等弹簧收敛。见步骤 5。 |

## 4. 减少动态不减少信息

| 一手资料与定位 | 官方示例或指引 | 桌面取舍与试用 |
| --- | --- | --- |
| [WebKit · Responsive Design for Motion / Example 5](https://webkit.org/blog/7551/responsive-design-for-motion/#dimensionality)、[Example 6](https://webkit.org/blog/7551/responsive-design-for-motion/#peripheral)，2017 年 Environment 官网默认/降动成对录像 | 例 5 的太阳能板阵列随滚动做 2.5D 倾斜，降动版改静态图；例 6 的可再生能源段落旁有持续飘动的叶片，降动版叶片停住。历史对照在文章内，不据此推断今天官网仍有这些效果。 | 两种主题一开始就不放全屏视差、滚动倾斜或飘动装饰。内容滚动就是滚动，不能触发背景表演。见步骤 1、6。 |
| [同文 · Using Reduce Motion on the Web](https://webkit.org/blog/7551/responsive-design-for-motion/#using-reduce-motion-on-the-web)，以及 “Don’t Reduce Too Much” | 文章给出 CSS 的 `prefers-reduced-motion` 与 JavaScript 监听；必要含义应改用简单动画或其他状态提示，而不是随动画一起删掉。 | 运行中响应降动；取消空间位移后直接落位或短淡入。选择、来源、焦点、发送、停止、审批结果及可关闭性仍应可辨。见步骤 6。 |

## 5. 试用步骤（当时记录，不是现行入口）

对应原型已按废案处理，下列步骤只保留当时离线试用约定，不再作为待评审或迁入正式端的入口。目录仍保留在 `prototypes/glass-workbench-prototype/`。

当时可在仓库根目录运行 `bun prototypes/glass-workbench-prototype/preview.mjs`，打开 `out/glass-workbench/omp-bot.html`。在文件地址后加 `?variant=reading&theme=light&review=1`；下面的主题、重播和辅助显示切换可用评审条。没有 `review=1` 时不显示评审条。演示使用虚构的 `atlas / dev`，不读真实项目、不请求模型、不运行工具。更完整的路径见[离线试用约定](../../prototypes/glass-workbench-prototype/REVIEW.md)。

1. **读文字，不看背景。** 在「排查缓存穿透」停在首屏，再慢慢把段落滚到顶栏下，最后回到顶部；对比边缘遮光有无。打开输入器的模型菜单，切浅色/深色并重复，查看菜单字、正文、代码、宽表和右页仍有清楚边界。点击窗口外再切回，检查高光收敛而正文不变淡；滚轮不应擅自收导航或资料。
2. **缩窗再放宽。** 左栏保持默认展开，点击 `src/cache.ts:42`。用窗口调整或开发者工具视口标尺比较客户区 1280、1080、908、907 CSS px：预期依次为满栏并排（268 + 532 + 480）、窄轨并排（56 + 544 + 480）、窄轨并排（56 + 512 + 340）、右页浮盖。回到 1280，应复原；拖过公开分隔线，记住自选宽度，缩窄再放宽，自动夹紧不应写回。再试方向键、`Shift` 大步、`Home/End` 到边、`Enter` 或双击复位，拖动中 `Esc` 取消。手动隐藏左栏再对比 851/852，右页应从浮盖变并排而左栏保持隐藏。680 和 320 的浮盖都应能关闭，且最上层之外不接受键盘焦点。
3. **对页与回原句。** 在引用附近停住，写一段草稿并选中部分文本。点 `src/cache.ts:42`，右页应定位到 `const value = await read(key);`，同时辨认会话、引用、标签的刻线。滚动文件，再用文件树打开测试文件；切回原标签应回到滚动位置，再点击原引用才回到第 42 行，且不产生重复标签。切换文件/改动视图，分别查看位置恢复；放大、还原、关闭右页，原句不应跳离视野，`Esc` 应把焦点还给可见来源（否则回开关）。切到「收拢错误提示」再回来，核对草稿、选区、展开项、资料页和正文位置。
4. **分开按下与执行。** 先在输入器的模型按钮上按住，拖到按钮外释放；只应看见按下反馈，菜单不打开。再正常释放，看菜单是否从按钮边缘展开，`Esc` 归焦。切 `approval` 状态，对「允许一次」重复移出释放：不应出现本轮改动、测试摘要或批准回执；再正常点击，才应收到本轮演示结果。重播后分别试拒绝、停止，二者都不应产生本轮已修改结果。
5. **中途改主意。** 在宽窗用 `Ctrl/Cmd+B` 连续收、放左栏，并在右页打开过程中用 `Esc` 收回，再立即重开；预期外壳从当时的位置转向，不闪到端点，文字不缩放。由 `welcome` 发送「修复重复请求，给我看改动和依据」，输入器落到底边后立即继续输入；回复进行中也应能编辑、排队、撤回或停止，不等动画结束。
6. **同一任务换辅助设置。** 在已打开的原型中打开「减少动态」，重复步骤 3–5；可用系统或 Chromium DevTools 的 `prefers-reduced-motion` 模拟验证运行时切换（不要用刷新代替）。再打开「实色」，分别观察浅、深主题的面边、焦点、选中及审批文字；降动不移走焦点，不改审批状态；实色只改呈现，不改可达动作。若截中途反向帧，先采时间再单独截图，别用录制帧间隔替代 GPU 性能数据。

## 6. 数字的归属

- **试制材质与版式，不是 Apple 色值或私有参数。** 浅/深纸面 `#F7F9FC` / `#15181D`，玻璃白/石墨填充 78% / 82%，局部模糊 18px、饱和度 125%、内高光 1px；合成超预算时先尝试 10px 模糊并去动态阴影，再换实色。正文列上限 720px、并排至少留 512px；左栏默认 268px（偏好 216–440px），窄轨 56px，右页默认 480px、并排至少 340px，右页并排所需余宽 852px，左侧在窗口宽不超过 850px 时浮出。圆端刻线 2 × 16px。这些单位均为 CSS px（比值、百分比除外），不是 Apple 的 point、设备像素或断点。
- **试制运动，不是系统曲线。** 悬停只变填充约 100ms；图标按钮按下 72ms 内到 0.98；跨组选中约 120ms 淡入；菜单位移 6px、约 160ms；输入壳/栏位约 260ms、标签标记约 180ms 为感知时长。质量归一为 1，面板 `ω=26 s⁻¹, ζ=1`，小标记 `ω=36 s⁻¹, ζ=0.82`，位移误差 <0.25px 且速度 <2px/s 时停；降动直接落位或 ≤80ms 淡入。WWDC23 的 `duration` / `bounce` 与 WWDC18 的 Music 示例都不是这些值的来源。
- **验收阈值，不是已测成绩。** 以合成后的背景检查正文 ≥4.5:1、关键图标与焦点 ≥3:1；离底锚点误差 ≤2px，贴底距末端 ≤5px；60Hz 环境目标为按下至首帧 ≤50ms、重复联动的 `requestAnimationFrame` 间隔 P95 ≤20ms。后者只是页面回调间隔，不等于显示/GPU 帧率。原型实测与用户放行另行记录，不能用 Apple 演示替代。
