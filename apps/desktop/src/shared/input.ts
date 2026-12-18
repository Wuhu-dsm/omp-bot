/** 输入器只持有本窗口授权的文件标识或用户粘贴的文本。 */
import type { ImageAnchor, InputAttachment, InputMediaKind, ProviderScope } from '@omp-bot/protocol';

/** 选择、拖放和目录浏览的同一文件凭据。 */
export interface InputFile {
  /** 本窗口本工作区内的不透明引用。 */ id: string;
  /** 安全显示名称。 */ name: string;
  /** 按真实文件类型区分展示。 */ kind: InputMediaKind | 'file' | 'folder';
  /** 有限大小的本地缩略图。 */ thumbnail?: string;
  /** 文件大小，文件夹不递归统计。 */ size?: number;
  /** 仅供界面展示的路径，不能据此申请读权限。 */ displayPath?: string;
}

/** 折叠文本与系统文件按界面顺序交付。 */
export type ComposerAsset = InputFile | (Extract<InputAttachment, { kind: 'paste' }> & {
  /** 多次粘贴相同文本仍是不同条目。 */ id: string;
});

/** 只接受页面粘贴事件的实际字节，不允许用外部图片网址替代。 */
export interface PastedData {
  /** 普通文本表示。 */ text?: string;
  /** 富文本表示。 */ html?: string;
  /** OMP 原生富文本。 */ rich?: string;
  /** 浏览器提供的内联文件。 */ files?: Array<{
    /** 剪贴板文件名。 */ name: string;
    /** 声明的媒体类型。 */ mime: string;
    /** 原始字节。 */ bytes: Uint8Array;
  }>;
}

/** 粘贴结果不得在检测到凭据时静默提交。 */
export interface PasteResult {
  /** 可编辑文字。 */ text: string;
  /** 恢复的原生附件。 */ files: ComposerAsset[];
  /** 各图片在本次纯文字中的原始位置。 */ imageAnchors?: ImageAnchor[];
  /** 是否需用户决定如何处理检测出的秘密。 */ sensitive: boolean;
  /** 当前 SDK 设置的大段粘贴选项阈值。 */ threshold?: number;
}

/** 本窗口工作区限定的输入操作，均不唤醒对话。 */
export interface InputApi {
  /** 项目相对文件名补全。 */ search(scope: ProviderScope, query: string): Promise<string[]>;
  /** 实际文件或目录对话框。 */ pick(scope: ProviderScope, kind: 'file' | 'folder'): Promise<InputFile[]>;
  /** 仅预加载层将拖入文件换成系统原生路径。 */ drop(scope: ProviderScope, files: File[]): Promise<InputFile[]>;
  /** 仅列出已授权的目录的直接子项。 */ children(scope: ProviderScope, id: string): Promise<InputFile[]>;
  /** 读取已获授权的本地图片数据网址。 */ image(scope: ProviderScope, id: string): Promise<string>;
  /** 合并真实粘贴事件与系统格式。 */ paste(scope: ProviderScope, data: PastedData): Promise<PasteResult>;
  /** 复制文字及选中的附件，按原位保留图片。 */
  copy(scope: ProviderScope, text: string, files: ComposerAsset[], imageAnchors?: ImageAnchor[]): Promise<void>;
}
